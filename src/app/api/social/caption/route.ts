import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { generatePostCaption, phasesShown } from '@/lib/postCaption';
import { reelCaptionPreview } from '@/lib/reelSources';

/**
 * Nový popisek k podkladu z fakt zakázky a z kapitol, které reel skutečně ukazuje.
 * Body: { assetId, prompt? } → uloží titulek + hashtagy (jen u podkladů, které ještě nejsou na Instagramu).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const assetId = Number(body?.assetId);
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';
  // Návrh pro reel, který ještě neexistuje (okno „Vytvořit reel"): { orderId, recordingIds } → jen vrátí text.
  if (!body?.assetId && body?.orderId) return previewForNewReel(Number(body.orderId), body.recordingIds, prompt);
  if (!Number.isInteger(assetId) || assetId <= 0 || assetId >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné assetId' }, { status: 400 });

  const asset = await prisma.marketingAsset.findUnique({
    where: { id: assetId }, include: { zakazka: { include: { dily: { include: { dil: true } } } } },
  });
  if (!asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });
  if (['PUBLISHING', 'PUBLISHED'].includes(asset.stav)) {
    return NextResponse.json({ error: 'Příspěvek už je na Instagramu, popisek se tu nemění.' }, { status: 409 });
  }
  try {
    const type = asset.typ === 'CAROUSEL' ? 'CAROUSEL' : 'REEL';
    // Názvy natáčení v podkladu — hodinář je pojmenoval podle práce („Olejování", „Regulace"…).
    let ids: number[] = [];
    try { ids = (JSON.parse(asset.natoceni_json || '[]') as unknown[]).map(Number).filter(Number.isInteger); } catch { /* bez natáčení */ }
    const sessions = ids.length
      ? (await prisma.zaznam.findMany({ where: { id: { in: ids } }, select: { nazev: true } })).map(z => z.nazev || '').filter(Boolean)
      : [];
    const result = await generatePostCaption(asset.zakazka, { type, phases: type === 'REEL' ? phasesShown(asset) : [], sessions, prompt });
    // AI trvá i desítky vteřin: mezitím mohl příspěvek odejít na Instagram. Starý kontejner má starý text.
    const saved = await prisma.marketingAsset.updateMany({
      where: { id: asset.id, stav: { notIn: ['PUBLISHING', 'PUBLISHED'] } },
      data: { titulek: result.caption, hashtagy: result.hashtags, meta_media_id: null },
    });
    if (saved.count !== 1) return NextResponse.json({ error: 'Příspěvek se mezitím publikoval, popisek se nezměnil.' }, { status: 409 });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('[Caption] Generování selhalo:', err);
    return NextResponse.json({ error: 'Popisek se nepodařilo vytvořit' }, { status: 500 });
  }
}

/**
 * Popisek pro nový reel před střihem: fakta zakázky, názvy natáčení a etapy servisu z popisu videí
 * (jen etapy — jednotlivé kroky ověří až střih podle snímků). Nic neukládá.
 */
async function previewForNewReel(orderId: number, rawIds: unknown, prompt: string) {
  const ids = Array.isArray(rawIds) ? rawIds.map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 2 ** 31).slice(0, 20) : [];
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31 || !ids.length) {
    return NextResponse.json({ error: 'Vyberte zakázku a aspoň jedno natáčení' }, { status: 400 });
  }
  const exists = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
  try {
    const result = await reelCaptionPreview(orderId, ids, prompt);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('[Caption] Návrh pro nový reel selhal:', err);
    return NextResponse.json({ error: 'Popisek se nepodařilo vytvořit' }, { status: 500 });
  }
}
