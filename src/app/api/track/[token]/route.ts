import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { normalizeOrderState, ORDER_STATE_LABEL, TRACK_STEP } from '@/lib/orderStates';
import { parseTimegrapher } from '@/lib/protocol';
import { clientLimitKey, publicOffer, rateLimit } from '@/lib/offers';
import { findByTrackingToken, trackPhotos } from '@/lib/trackingToken';
import { greetingName, withCustomerTexts } from '@/lib/customerTexts';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    // Hádání tokenů: max 60 dotazů za minutu z jedné IP.
    if (!rateLimit(`track:${clientLimitKey(request)}`, 60, 60_000)) {
      return NextResponse.json({ error: 'Příliš mnoho požadavků' }, { status: 429 });
    }
    if (!token || !TOKEN_RE.test(token)) {
      return NextResponse.json({ error: 'Zakázka s tímto kódem nebyla nalezena' }, { status: 404 });
    }

    const orderId = await findByTrackingToken(token);
    const stored = orderId === null ? null : await prisma.zakazka.findUnique({
      where: { id: orderId },
      include: {
        zakaznik: { select: { jmeno: true } },
        fotky: { orderBy: { orderIndex: 'asc' }, select: { id: true, url_cesta: true, typ: true, orderIndex: true } },
      },
    });
    if (!stored || stored.typ_zakazky === 'Flip' || stored.zakaznik?.jmeno === 'Interní Flip') {
      return NextResponse.json({ error: 'Zakázka s tímto kódem nebyla nalezena' }, { status: 404 });
    }
    // Zákazník vidí texty opravené AI (diakritika, velká písmena); originál v DB zůstává.
    const order = withCustomerTexts(stored);

    const state = normalizeOrderState(order.stav);
    const completed = state === 'Hotovo' || state === 'Předáno' || state === 'Odevzdáno' || state === 'Prodano';

    // Zákazníkovi ukazujeme jen výstupní (finální) měření, a to až po dokončení.
    const readings = completed ? parseTimegrapher(order.timegrapher_out) : [];
    // Průměr přes všechny naměřené polohy (stejně jako servisní záznam).
    const mean = (k: 'd' | 'a' | 'b') => { const v = readings.map(r => r[k]).filter((x): x is number => x !== null); return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null; };

    // Interní jméno „Interní Flip" zákazníkovi nikdy neukazujeme.
    // Ven jde jen křestní jméno pro pozdrav; příjmení veřejná stránka nepotřebuje.
    const customerName = order.zakaznik?.jmeno && order.zakaznik.jmeno !== 'Interní Flip' ? order.zakaznik.jmeno.trim().split(/\s+/)[0] : null;
    // Oslovení v 5. pádě („Dobrý den, Ado"); '' = jméno není osobní (pozdrav bez jména).
    const greeting = greetingName(stored);

    return NextResponse.json({
      orderId: order.id,
      brand: order.znacka,
      model: order.model || '',
      caliber: order.kalibr,
      customerName,
      greeting,
      status: state ? ORDER_STATE_LABEL[state] : order.stav,
      currentStep: state ? TRACK_STEP[state] : 1,
      receivedAt: order.prijato_kdy,
      completedAt: order.dokonceno_kdy,
      deadline: order.deadline,
      photos: trackPhotos(token, order.fotky),
      timegrapher: readings.length
        ? { rate: mean('d'), amplitude: mean('a'), beatError: mean('b'), positionsCount: readings.length }
        : null,
      hasProtocol: completed,
      protocolUrl: completed ? `/api/track/${token}/protocol` : null,
      offer: await publicOffer(order.id),
    }, { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  } catch (error) {
    console.error('Tracking API error:', error);
    return NextResponse.json({ error: 'Chyba serveru' }, { status: 500 });
  }
}
