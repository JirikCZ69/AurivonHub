import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { AURIVON_SYSTEM_RULES, formatWatchFacts, LLMUnavailableError, queryLLM } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';

const EDITABLE_STATES = new Set(['PENDING', 'READY_FOR_REVIEW', 'REJECTED']);

export async function GET() {
  try {
    const assets = await prisma.marketingAsset.findMany({
      include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
      orderBy: { vytvoreno_kdy: 'desc' },
    });
    return NextResponse.json({ assets });
  } catch (error) {
    console.error('Failed to fetch marketing assets:', error);
    return NextResponse.json({ error: 'Chyba při načítání marketingových podkladů' }, { status: 500 });
  }
}

/**
 * Nový návrh příspěvku. Bez orderId se vezme nejnovější rozpracovaná/prodejní zakázka.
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

    const facts = factsFromOrder(order);
    const llmPrompt = `${type === 'REEL'
      ? 'Napiš krátký popisek k Instagram Reelu (video z ponku) v češtině.'
      : 'Napiš popisek k Instagram karuselu fotek v češtině.'}
Fakta (nic jiného nepoužívej):
${formatWatchFacts(facts)}
${prompt ? `Pokyn hodináře: "${prompt}"` : ''}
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
