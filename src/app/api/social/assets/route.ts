import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { reelSourceLabel } from '@/lib/recordings';
import { generatePostCaption } from '@/lib/postCaption';
import { parseCarouselJson } from '@/lib/carousel';
import { isCarouselPhoto } from '@/lib/carouselPhoto';

const EDITABLE_STATES = new Set(['PENDING', 'READY_FOR_REVIEW', 'REJECTED']);

/**
 * Výběr fotek pro karusel (pořadí = pořadí v postu). Fotky musí patřit k zakázce a být JPG, PNG nebo WebP
 * (ven jdou vždy slidy v JPEG); 2–10 kusů. Vrací chybu nebo JSON pro kandidati_json.
 */
async function validatePhotoSelection(orderId: number, raw: unknown): Promise<{ error: string } | { json: string }> {
  if (!Array.isArray(raw)) return { error: 'photoIds musí být pole ID fotek' };
  const ids = raw.map(Number);
  if (ids.some(id => !Number.isInteger(id) || id <= 0 || id >= 2 ** 31)) return { error: 'Neplatné ID fotky' };
  if (new Set(ids).size !== ids.length) return { error: 'Fotka je ve výběru dvakrát' };
  if (ids.length < 2 || ids.length > 10) return { error: 'Karusel potřebuje 2–10 fotek' };
  const photos = await prisma.fotka.findMany({ where: { id: { in: ids }, zakazka_id: orderId }, select: { id: true, url_cesta: true } });
  if (photos.length !== ids.length) return { error: 'Některá fotka nepatří k této zakázce' };
  if (!photos.every(isCarouselPhoto)) return { error: 'Do karuselu jdou jen fotky JPG, PNG a WebP' };
  return { json: JSON.stringify({ photoIds: ids }) };
}

export async function GET(request?: NextRequest) {
  try {
    // ?pro=prehled — jen to, co čte přehled (bez fotek, natáčení a textů), ať se dashboard načte rychle i přes mobil.
    if (request?.nextUrl.searchParams.get('pro') === 'prehled') {
      const lite = await prisma.marketingAsset.findMany({
        select: {
          id: true, stav: true, typ: true, faze: true, permalink: true, publikovano_kdy: true, metriky_json: true, zakazka_id: true,
          zakazka: { select: { znacka: true, model: true } },
        },
        orderBy: { vytvoreno_kdy: 'desc' },
      });
      return NextResponse.json({ assets: lite });
    }
    const assets = await prisma.marketingAsset.findMany({
      include: {
        zakazka: {
          select: {
            id: true, znacka: true, model: true, stav: true, kalibr: true,
            fotky: { select: { id: true, url_cesta: true }, orderBy: { orderIndex: 'asc' } },
          },
        },
      },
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

    // Popisek jen z fakt zakázky: práce přesně podle zápisu, tvrzení AI bez opory se vyřadí (lib/postCaption).
    const { caption, hashtags, note } = await generatePostCaption(order, { type, prompt });

    const newAsset = await prisma.marketingAsset.create({
      data: {
        zakazka_id: order.id,
        faze: order.stav === 'Na prodej' ? 'FLIP' : 'SERVIS',
        typ: type,
        stav: type === 'CAROUSEL' ? 'READY_FOR_REVIEW' : 'PENDING', // Reel čeká na video
        hook_index: 0,
        kandidati_json: selectionJson,
        titulek: caption,
        hashtagy: hashtags,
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
    if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné ID' }, { status: 400 });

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
      const current = await prisma.marketingAsset.findUnique({ where: { id }, select: { zakazka_id: true, typ: true, stav: true, kandidati_json: true } });
      if (!current) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
      if (current.typ !== 'CAROUSEL') return NextResponse.json({ error: 'Výběr fotek má jen karusel' }, { status: 400 });
      if (!EDITABLE_STATES.has(current.stav)) return NextResponse.json({ error: 'Naplánovaný nebo publikovaný post už nejde měnit' }, { status: 409 });
      const sel = await validatePhotoSelection(current.zakazka_id, body.photoIds);
      if ('error' in sel) return NextResponse.json({ error: sel.error }, { status: 400 });
      // Nový výběr = staré slidy neplatí (vyrobí se znovu); nastavení textu a závěru zůstává.
      const prevOptions = parseCarouselJson(current.kandidati_json).options;
      data.kandidati_json = JSON.stringify({ ...JSON.parse(sel.json), ...(prevOptions ? { options: prevOptions } : {}) });
    }
    // Stav se ručně mění jen mezi „pracovními" stavy; PUBLISHED/SCHEDULED řídí publish API.
    if (body.stav !== undefined) {
      if (!EDITABLE_STATES.has(body.stav)) return NextResponse.json({ error: 'Tento stav nelze nastavit ručně' }, { status: 400 });
      data.stav = body.stav;
      data.schvaleno_kdy = null; // zrušený plán si nesmí nechat starý čas
    }

    // Obsah i stav jde měnit jen před publikací. Zápis je podmíněný, aby souběžná publikace nevydala post dvakrát.
    // Změna obsahu zneplatní připravený Meta kontejner (nese starý text a fotky).
    const contentChanged = ['titulek', 'hashtagy', 'hook_index', 'kandidati_json'].some(k => k in data);
    const changed = await prisma.marketingAsset.updateMany({
      where: { id, stav: { notIn: ['PUBLISHING', 'PUBLISHED', 'PROCESSING'] } },
      data: { ...data, ...(contentChanged ? { meta_media_id: null } : {}) },
    });
    const updated = await prisma.marketingAsset.findUnique({
      where: { id },
      include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
    });
    if (!updated) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
    if (changed.count !== 1) return NextResponse.json({ error: 'Podklad se právě zpracovává nebo je publikovaný — teď ho nejde měnit.' }, { status: 409 });
    return NextResponse.json({ success: true, asset: updated });
  } catch (error) {
    console.error('Failed to update asset:', error);
    return NextResponse.json({ error: 'Chyba při aktualizaci podkladu' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné ID' }, { status: 400 });

    const asset = await prisma.marketingAsset.findUnique({ where: { id }, select: { stav: true } });
    if (!asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
    if (asset.stav === 'PUBLISHED' || asset.stav === 'PUBLISHING') {
      return NextResponse.json({ error: 'Publikovaný podklad nelze smazat (zůstává jako záznam o publikaci)' }, { status: 409 });
    }

    // Podmíněně: plánovač mohl mezitím začít publikovat.
    const gone = await prisma.marketingAsset.deleteMany({ where: { id, stav: { notIn: ['PUBLISHED', 'PUBLISHING'] } } });
    if (gone.count !== 1) return NextResponse.json({ error: 'Příspěvek se právě publikuje, už ho nejde smazat' }, { status: 409 });
    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error('Failed to delete marketing asset:', error);
    return NextResponse.json({ error: 'Chyba při odstraňování návrhu' }, { status: 500 });
  }
}
