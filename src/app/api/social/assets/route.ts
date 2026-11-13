import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { reelSourceLabel } from '@/lib/recordings';
import { AURIVON_SYSTEM_RULES, formatWatchFacts, LLMUnavailableError, queryLLM } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';

const EDITABLE_STATES = new Set(['PENDING', 'READY_FOR_REVIEW', 'REJECTED']);

/**
 * Výběr fotek pro karusel (pořadí = pořadí v postu). Fotky musí patřit k zakázce a být JPEG
 * (Instagram API jiné formáty v karuselu nebere); 2–10 kusů. Vrací chybu nebo JSON pro kandidati_json.
 */
async function validatePhotoSelection(orderId: number, raw: unknown): Promise<{ error: string } | { json: string }> {
  if (!Array.isArray(raw)) return { error: 'photoIds musí být pole ID fotek' };
  const ids = raw.map(Number);
  if (ids.some(id => !Number.isInteger(id) || id <= 0)) return { error: 'Neplatné ID fotky' };
  if (new Set(ids).size !== ids.length) return { error: 'Fotka je ve výběru dvakrát' };
  if (ids.length < 2 || ids.length > 10) return { error: 'Karusel potřebuje 2–10 fotek' };
  const photos = await prisma.fotka.findMany({ where: { id: { in: ids }, zakazka_id: orderId }, select: { id: true, url_cesta: true } });
  if (photos.length !== ids.length) return { error: 'Některá fotka nepatří k této zakázce' };
  if (photos.some(p => !/\.jpe?g$/i.test(p.url_cesta))) return { error: 'Do karuselu jdou jen fotky JPEG' };
  return { json: JSON.stringify({ photoIds: ids }) };
}

export async function GET() {
  try {
    const assets = await prisma.marketingAsset.findMany({
      include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
      orderBy: { vytvoreno_kdy: 'desc' },
    });
    // Ze kterých natáčení reel je („Demontáž", „Demontáž + Čištění", „Celý servis").
    const recs = await prisma.zaznam.findMany({
      where: { zakazka_id: { in: [...new Set(assets.map(a => a.zakazka_id))] } },
      select: { id: true, zakazka_id: true, nazev: true, zacatek: true, vytvoreno: true, _count: { select: { soubory: true } } },
    });
    const idsOf = (a: { natoceni_json: string | null; zaznam_id: number | null }): number[] => {
      try { const v = a.natoceni_json ? JSON.parse(a.natoceni_json) : null; if (Array.isArray(v)) return v; } catch { /* níže */ }
      return a.zaznam_id ? [a.zaznam_id] : [];
    };
    return NextResponse.json({
      assets: assets.map(a => ({
        ...a,
        natoceni: reelSourceLabel(idsOf(a), recs.filter(z => z.zakazka_id === a.zakazka_id).map(z => ({ ...z, maVideo: z._count.soubory > 0 }))),
      })),
    });
  } catch (error) {
    console.error('Failed to fetch marketing assets:', error);
    return NextResponse.json({ error: 'Chyba při načítání marketingových podkladů' }, { status: 500 });
  }
}

/**
 * Nový návrh příspěvku: { type, orderId?, photoIds? (karusel, v pořadí), prompt? }.
 * Bez orderId se vezme nejnovější rozpracovaná/prodejní zakázka.
 * Hooky (kandidati_json) se NEVYMÝŠLEJÍ — doplní je až skutečný střih (video_cutter.py).
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const type = body.type === 'CAROUSEL' ? 'CAROUSEL' : 'REEL';
    const orderId = body.orderId !== undefined ? Number(body.orderId) : null;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';

    const order = orderId
      ? await prisma.zakazka.findUnique({ where: { id: orderId }, include: { dily: { include: { dil: true } } } })
      : await prisma.zakazka.findFirst({
          where: { stav: { notIn: ['Prodano', 'Prodáno'] } },
          orderBy: { id: 'desc' },
          include: { dily: { include: { dil: true } } },
        });
    if (!order) return NextResponse.json({ error: 'Nenalezena žádná zakázka pro návrh' }, { status: 404 });

    let selectionJson: string | null = null;
    if (type === 'CAROUSEL' && body.photoIds !== undefined) {
      const sel = await validatePhotoSelection(order.id, body.photoIds);
      if ('error' in sel) return NextResponse.json({ error: sel.error }, { status: 400 });
      selectionJson = sel.json;
    }

    // Na Instagram cena nikdy nejde (jen odkaz na web) — AI ji proto ani nedostane.
    const facts = { ...factsFromOrder(order), price: null };
    const llmPrompt = `${type === 'REEL'
      ? 'Napiš krátký popisek k Instagram Reelu (video z ponku) v češtině.'
      : 'Napiš popisek k Instagram karuselu fotek v češtině.'}
Fakta (nic jiného nepoužívej):
${formatWatchFacts(facts)}
${prompt ? `Pokyn hodináře: "${prompt}"` : ''}
Nikdy neuváděj cenu ani částky v Kč. Naměřené hodnoty shrň do jedné věty (rozsah odchylky a amplitudy), nevypisuj tabulku poloh.
Před hashtagy dej řádek: „Víc na webu Aurivon, odkaz najdete v biu."
Na konec 3-5 hashtagů včetně #Aurivon.`;

    let caption: string;
    let note: string | null = null;
    try {
      ({ text: caption } = await queryLLM(llmPrompt, { systemPrompt: AURIVON_SYSTEM_RULES, temperature: 0.6, timeoutMs: 20000 }));
    } catch (e) {
      if (!(e instanceof LLMUnavailableError)) throw e;
      caption = `${order.znacka} ${order.model || ''}`.trim();
      note = 'AI není dostupná — popisek obsahuje jen název hodinek, doplňte ho ručně.';
    }

    const brandTag = `#${order.znacka.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()}`;
    const newAsset = await prisma.marketingAsset.create({
      data: {
        zakazka_id: order.id,
        faze: order.stav === 'Na prodej' ? 'FLIP' : 'SERVIS',
        typ: type,
        stav: type === 'CAROUSEL' ? 'READY_FOR_REVIEW' : 'PENDING', // Reel čeká na video
        hook_index: 0,
        kandidati_json: selectionJson,
        titulek: caption,
        hashtagy: `${brandTag} #aurivon #watchmaker`,
        chyba_zprava: note,
      },
      include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
    });

    return NextResponse.json({ success: true, asset: newAsset });
  } catch (error) {
    console.error('Failed to create proposal:', error);
    return NextResponse.json({ error: 'Chyba při generování návrhu' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const id = Number(body?.id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Chybí platné ID' }, { status: 400 });

    const data: Record<string, unknown> = {};
    if (typeof body.titulek === 'string') {
      if (body.titulek.length > 2200) return NextResponse.json({ error: 'Popisek je delší než 2200 znaků' }, { status: 400 });
      data.titulek = body.titulek;
    }
    if (typeof body.hashtagy === 'string') data.hashtagy = body.hashtagy.slice(0, 500);
    if (body.hook_index !== undefined) {
      const h = Number(body.hook_index);
      if (!Number.isInteger(h) || h < 0 || h > 4) return NextResponse.json({ error: 'hook_index musí být 0–4' }, { status: 400 });
      data.hook_index = h;
    }
    if (body.photoIds !== undefined) {
      const current = await prisma.marketingAsset.findUnique({ where: { id }, select: { zakazka_id: true, typ: true, stav: true } });
      if (!current) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
      if (current.typ !== 'CAROUSEL') return NextResponse.json({ error: 'Výběr fotek má jen karusel' }, { status: 400 });
      if (!EDITABLE_STATES.has(current.stav)) return NextResponse.json({ error: 'Naplánovaný nebo publikovaný post už nejde měnit' }, { status: 409 });
      const sel = await validatePhotoSelection(current.zakazka_id, body.photoIds);
      if ('error' in sel) return NextResponse.json({ error: sel.error }, { status: 400 });
      data.kandidati_json = sel.json;
    }
    // Stav se ručně mění jen mezi „pracovními" stavy; PUBLISHED/SCHEDULED řídí publish API.
    if (body.stav !== undefined) {
      if (!EDITABLE_STATES.has(body.stav)) return NextResponse.json({ error: 'Tento stav nelze nastavit ručně' }, { status: 400 });
      data.stav = body.stav;
    }

    const updated = await prisma.marketingAsset.update({
      where: { id },
      data,
      include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
    });
    return NextResponse.json({ success: true, asset: updated });
  } catch (error) {
    console.error('Failed to update asset:', error);
    return NextResponse.json({ error: 'Chyba při aktualizaci podkladu' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Chybí platné ID' }, { status: 400 });

    const asset = await prisma.marketingAsset.findUnique({ where: { id }, select: { stav: true } });
    if (!asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
    if (asset.stav === 'PUBLISHED' || asset.stav === 'PUBLISHING') {
      return NextResponse.json({ error: 'Publikovaný podklad nelze smazat (zůstává jako záznam o publikaci)' }, { status: 409 });
    }

    await prisma.marketingAsset.delete({ where: { id } });
    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error('Failed to delete marketing asset:', error);
    return NextResponse.json({ error: 'Chyba při odstraňování návrhu' }, { status: 500 });
  }
}
