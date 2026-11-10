import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml } from '@/lib/protocol';
import { normalizeOrderState } from '@/lib/orderStates';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;

/** Veřejný servisní protokol pro zákazníka — přístup jen přes neuhodnutelný sledovací token. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return new NextResponse('Protokol nenalezen', { status: 404 });

  const order = await prisma.zakazka.findUnique({
    where: { trackingToken: token },
    include: { zakaznik: true, dily: { include: { dil: true } } },
  });
  if (!order || normalizeOrderState(order.stav) !== 'Hotovo') {
    return new NextResponse('Protokol zatím není k dispozici', { status: 404 });
  }

  return new NextResponse(buildProtocolHtml(order), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}
