import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml, parseProtocolLang } from '@/lib/protocol';
import { buildPrintProtocolHtml } from '@/lib/protocolPrint';
import { currentTexts, withCustomerTexts } from '@/lib/customerTexts';

/** ?lang=cs|en (výchozí en), ?print=1 → po načtení rovnou otevře tisk.
 *  Výchozí je oficiální A4 protokol k tisku; ?v=zaznam vrátí přívětivý servisní záznam jako na /track. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (isNaN(orderId)) {
    return new NextResponse('Neplatné ID zakázky', { status: 400 });
  }

  const order = await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { zakaznik: true, dily: { include: { dil: true } }, nabidky: { where: { stav: 'SCHVALENO' }, orderBy: { verze: 'desc' }, take: 1 },
      fotky: { orderBy: { orderIndex: 'asc' }, select: { url_cesta: true, typ: true, orderIndex: true } }, zaznamy: { select: { nazev: true } } },
  });
  if (!order) {
    return new NextResponse('Zakázka nenalezena', { status: 404 });
  }

  // Texty opravené AI (diakritika, oslovení v 5. pádě); bez nich originál.
  const shown = { ...withCustomerTexts(order), osloveni: currentTexts(order)?.osloveni };
  const q = new URL(request.url).searchParams;
  const lang = parseProtocolLang(q.get('lang'));
  const autoPrint = q.get('print') === '1';
  const html = q.get('v') === 'zaznam' ? buildProtocolHtml(shown, lang, { autoPrint }) : buildPrintProtocolHtml(shown, lang, { autoPrint });
  return new NextResponse(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
