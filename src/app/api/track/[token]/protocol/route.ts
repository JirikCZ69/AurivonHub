import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml, parseProtocolLang } from '@/lib/protocol';
import { findByTrackingToken, trackPhotos } from '@/lib/trackingToken';
import { clientLimitKey, rateLimit } from '@/lib/offers';
import { normalizeOrderState } from '@/lib/orderStates';
import { aiVocative, withCustomerTexts } from '@/lib/customerTexts';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;

/** Veřejný servisní protokol pro zákazníka — přístup jen přes neuhodnutelný sledovací token. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return new NextResponse('Protokol nenalezen', { status: 404 });

  if (!rateLimit(`protocol:${clientLimitKey(request)}`, 60, 10 * 60_000)) return new NextResponse('Příliš mnoho požadavků, zkuste to za chvíli.', { status: 429 });

  const orderId = await findByTrackingToken(token);
  const order = orderId === null ? null : await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { zakaznik: true, dily: { include: { dil: true } }, nabidky: { where: { stav: 'SCHVALENO' }, orderBy: { verze: 'desc' }, take: 1 },
      fotky: { orderBy: { orderIndex: 'asc' }, select: { id: true, url_cesta: true, typ: true, orderIndex: true } }, zaznamy: { select: { nazev: true } } },
  });
  if (!order || order.typ_zakazky === 'Flip' || order.zakaznik?.jmeno === 'Interní Flip') {
    return new NextResponse('Protokol zatím není k dispozici', { status: 404 });
  }
  const state = normalizeOrderState(order.stav);
  const isDone = state === 'Hotovo' || state === 'Předáno' || state === 'Odevzdáno' || state === 'Prodano';
  if (!isDone) {
    return new NextResponse('Protokol zatím není k dispozici', { status: 404 });
  }

  // Texty opravené AI (diakritika, oslovení v 5. pádě); bez nich originál.
  const shown = { ...withCustomerTexts(order), fotky: trackPhotos(token, order.fotky), osloveni: aiVocative(order) };
  const lang = parseProtocolLang(new URL(request.url).searchParams.get('lang'));
  return new NextResponse(buildProtocolHtml(shown, lang), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' },
  });
}
