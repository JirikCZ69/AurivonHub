import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildProtocolHtml } from '@/lib/protocol';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  if (isNaN(orderId)) {
    return new NextResponse('Neplatné ID zakázky', { status: 400 });
  }

  const order = await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { zakaznik: true, dily: { include: { dil: true } } },
  });
  if (!order) {
    return new NextResponse('Zakázka nenalezena', { status: 404 });
  }

  return new NextResponse(buildProtocolHtml(order), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
