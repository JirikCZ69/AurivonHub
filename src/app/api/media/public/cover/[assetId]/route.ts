import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import prisma from '@/lib/prisma';
import { verifyMediaSignature } from '@/lib/instagram';
import { streamFile } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Veřejný, časově omezený a podepsaný odkaz na obálku reelu (JPEG 1080×1920) — jen pro Instagram API
 * (cover_url při vytvoření Reels kontejneru). Bez platného podpisu 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const assetId = Number((await params).assetId);
  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  if (!Number.isInteger(assetId) || !verifyMediaSignature(assetId, exp, sig, 'cover')) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId }, select: { thumbnail_cesta: true } });
  if (!asset?.thumbnail_cesta || !fs.existsSync(asset.thumbnail_cesta)) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  return streamFile(asset.thumbnail_cesta, request.headers.get('range'));
}
