import { NextResponse } from 'next/server';
import path from 'path';
import prisma from '@/lib/prisma';
import { clientLimitKey, rateLimit } from '@/lib/offers';
import { isInside } from '@/lib/videoStream';
import { findByTrackingToken } from '@/lib/trackingToken';
import { publicJpeg } from '@/lib/publicPhoto';

export const dynamic = 'force-dynamic';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;
const notFound = () => new NextResponse('Nenalezeno', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/**
 * Fotka zakázky pro zákazníka. Přístup jen s jeho sledovacím tokenem a jen k fotkám jeho zakázky;
 * ven jde zmenšená kopie bez EXIF (bez polohy dílny). Zneplatněním tokenu přestanou jít i fotky.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; photoId: string }> }) {
  const { token, photoId } = await params;
  if (!TOKEN_RE.test(token) || !/^[1-9]\d{0,8}$/.test(photoId)) return notFound();
  if (!rateLimit(`track-photo:${clientLimitKey(request)}`, 300, 60_000)) return new NextResponse('Příliš mnoho požadavků', { status: 429 });
  const orderId = await findByTrackingToken(token);
  if (orderId === null) return notFound();
  const photo = await prisma.fotka.findFirst({
    where: { id: Number(photoId), zakazka_id: orderId, zakazka: { typ_zakazky: { not: 'Flip' } } },
    select: { url_cesta: true },
  });
  if (!photo) return notFound();
  const root = path.join(process.cwd(), 'public', 'uploads');
  const disk = path.join(process.cwd(), 'public', ...photo.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
  if (!isInside(root, disk)) return notFound();
  try {
    const data = await publicJpeg(disk, 1600);
    return new NextResponse(new Uint8Array(data), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
  } catch {
    return notFound();
  }
}
