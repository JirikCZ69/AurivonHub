import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import { verifyMediaSignature } from '@/lib/instagram';
import { streamFile, isInside } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Veřejný, časově omezený a podepsaný odkaz na fotku zakázky v plném rozlišení (bez ořezu) —
 * pro eBay, který si fotky při vystavení stáhne ke svým serverům. Bez platného podpisu 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ photoId: string }> }) {
  const photoId = Number((await params).photoId);
  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  if (!Number.isInteger(photoId) || !verifyMediaSignature(photoId, exp, sig, 'photo-full')) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  const photo = await prisma.fotka.findUnique({ where: { id: photoId }, select: { url_cesta: true } });
  if (!photo) return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  const publicDir = path.join(process.cwd(), 'public');
  const diskPath = path.join(publicDir, ...photo.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
  if (!isInside(publicDir, diskPath) || !fs.existsSync(diskPath)) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  return streamFile(diskPath, request.headers.get('range'));
}
