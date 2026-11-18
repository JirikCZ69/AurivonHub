import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { generatePostCaption, phasesShown } from '@/lib/postCaption';

/**
 * Nový popisek k podkladu z fakt zakázky a z kapitol, které reel skutečně ukazuje.
 * Body: { assetId, prompt? } → uloží titulek + hashtagy (jen u podkladů, které ještě nejsou na Instagramu).
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const assetId = Number(body?.assetId);
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 500) : '';
  if (!Number.isInteger(assetId) || assetId <= 0) return NextResponse.json({ error: 'Chybí platné assetId' }, { status: 400 });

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
    await prisma.marketingAsset.update({ where: { id: asset.id }, data: { titulek: result.caption, hashtagy: result.hashtags } });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('[Caption] Generování selhalo:', err);
    return NextResponse.json({ error: 'Popisek se nepodařilo vytvořit' }, { status: 500 });
  }
}
