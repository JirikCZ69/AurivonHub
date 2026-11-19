import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml, parseProtocolLang } from '@/lib/protocol';

/** ?lang=cs|en (výchozí en), ?print=1 → po načtení rovnou otevře tisk. */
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

  const q = new URL(request.url).searchParams;
  return new NextResponse(buildProtocolHtml(order, parseProtocolLang(q.get('lang')), { autoPrint: q.get('print') === '1' }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
