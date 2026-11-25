import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { orderEventEmitter, recordOrderEvent } from '@/lib/orderEvents';
import { getInstagramStatus, publishAsset, PUBLISHABLE_STATES, PublishBlockedError } from '@/lib/instagram';

/**
 * POST { assetId, caption?, scheduledFor? }
 *  - scheduledFor (ISO čas v budoucnu) → stav SCHEDULED; publikuje plánovač v instrumentation.
 *  - bez scheduledFor → okamžitá publikace přes Meta Graph API.
 * Pokud Instagram není napojen, vrací 412 s přesným důvodem a podklad nemění.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const assetId = Number(body?.assetId);
  const caption = typeof body?.caption === 'string' ? body.caption : undefined;
  if (!Number.isInteger(assetId) || assetId <= 0 || assetId >= 2 ** 31) {
    return NextResponse.json({ error: 'assetId musí být kladné celé číslo' }, { status: 400 });
  }
  if (caption !== undefined && caption.length > 2200) {
    return NextResponse.json({ error: 'Popisek je delší než limit Instagramu (2200 znaků)' }, { status: 400 });
  }

  const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId } });
  if (!asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });

  // Plánování
  if (body?.scheduledFor) {
    const when = new Date(typeof body.scheduledFor === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(body.scheduledFor) ? body.scheduledFor : NaN);
    if (isNaN(when.getTime())) return NextResponse.json({ error: 'Neplatný čas publikace' }, { status: 400 });
    if (when.getTime() < Date.now() - 60_000) return NextResponse.json({ error: 'Čas publikace je v minulosti' }, { status: 400 });
    // Překlep v roce (2030, 9999) by příspěvek tiše pohřbil.
    if (when.getTime() > Date.now() + 366 * 86_400_000) return NextResponse.json({ error: 'Čas publikace je víc než rok dopředu. Zkontrolujte datum.' }, { status: 400 });
    if (asset.stav === 'PUBLISHED' || asset.stav === 'PUBLISHING') {
      return NextResponse.json({ error: 'Podklad je už publikovaný' }, { status: 409 });
    }
    if (asset.typ === 'REEL' && !asset.video_cesta) {
      return NextResponse.json({ error: 'Reel nemá vyrenderované video — nejdřív ho sestříhejte.' }, { status: 412 });
    }

    // Podmíněně: mezi kontrolou a zápisem mohl začít střih nebo publikace.
    const done = await prisma.marketingAsset.updateMany({
      where: { id: assetId, stav: { in: PUBLISHABLE_STATES } },
      data: {
        stav: 'SCHEDULED', schvaleno_kdy: when, chyba_zprava: null,
        ...(caption !== undefined ? { titulek: caption, ...(caption !== asset.titulek ? { meta_media_id: null } : {}) } : {}),
      },
    });
    if (done.count !== 1) {
      return NextResponse.json({ error: 'Podklad se právě stříhá, publikuje, nebo je zamítnutý — teď ho nejde naplánovat.' }, { status: 409 });
    }
    const updated = await prisma.marketingAsset.findUniqueOrThrow({ where: { id: assetId } });
    await recordOrderEvent(asset.zakazka_id, 'ASSET_SCHEDULED', null, null, { assetId, scheduledFor: when.toISOString() });
    orderEventEmitter.emit('order_event', { orderId: asset.zakazka_id, type: 'ASSET_SCHEDULED', timestamp: new Date().toISOString() });

    const ig = await getInstagramStatus();
    return NextResponse.json({
      success: true,
      asset: updated,
      instagramReady: ig.ready,
      warning: ig.ready ? null : `Naplánováno, ale Instagram zatím není napojen: ${ig.problems.join(' ')} Publikace proběhne až po napojení.`,
    });
  }

  // Okamžitá publikace
  try {
    const result = await publishAsset(assetId, caption);
    orderEventEmitter.emit('order_event', { orderId: asset.zakazka_id, type: 'ASSET_PUBLISHED', permalink: result.permalink, timestamp: new Date().toISOString() });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof PublishBlockedError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('[PUBLISH ERROR]', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Publikace selhala' }, { status: 502 });
  }
}
