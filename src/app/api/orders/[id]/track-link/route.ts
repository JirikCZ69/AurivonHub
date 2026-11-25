import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';
import { rotateTrackingToken } from '@/lib/trackingToken';

export const dynamic = 'force-dynamic';

/** Nový odkaz pro zákazníka; starý přestane okamžitě platit. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
  const order = await prisma.zakazka.findUnique({ where: { id }, select: { typ_zakazky: true } });
  if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
  if (order.typ_zakazky === 'Flip') return NextResponse.json({ error: 'Vlastní hodinky odkaz pro zákazníka nemají' }, { status: 409 });
  const trackingToken = await rotateTrackingToken(id);
  await recordOrderEvent(id, 'TRACK_LINK_ROTATED', null, null, {});
  return NextResponse.json({ trackingToken });
}
