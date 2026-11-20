import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml, parseProtocolLang } from '@/lib/protocol';
import { normalizeOrderState } from '@/lib/orderStates';
import { currentTexts, withCustomerTexts } from '@/lib/customerTexts';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;

/** Veřejný servisní protokol pro zákazníka — přístup jen přes neuhodnutelný sledovací token. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return new NextResponse('Protokol nenalezen', { status: 404 });

  const order = await prisma.zakazka.findUnique({
    where: { trackingToken: token },
    include: { zakaznik: true, dily: { include: { dil: true } }, nabidky: { where: { stav: 'SCHVALENO' }, orderBy: { verze: 'desc' }, take: 1 },
      fotky: { orderBy: { orderIndex: 'asc' }, select: { url_cesta: true, typ: true, orderIndex: true } }, zaznamy: { select: { nazev: true } } },
  });
  if (!order || normalizeOrderState(order.stav) !== 'Hotovo') {
    return new NextResponse('Protokol zatím není k dispozici', { status: 404 });
  }

  // Texty opravené AI (diakritika, oslovení v 5. pádě); bez nich originál.
  const shown = { ...withCustomerTexts(order), osloveni: currentTexts(order)?.osloveni };
  const lang = parseProtocolLang(new URL(request.url).searchParams.get('lang'));
  return new NextResponse(buildProtocolHtml(shown, lang), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}
