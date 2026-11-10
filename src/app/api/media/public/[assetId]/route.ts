import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import prisma from '@/lib/prisma';
import { verifyMediaSignature } from '@/lib/instagram';
import { streamFile } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Veřejný, časově omezený a podepsaný odkaz na video — slouží výhradně Meta Graph API,
 * která si Reel stahuje sama. Bez platného podpisu 404 (neprozrazuje existenci).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  const assetId = Number((await params).assetId);
  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  if (!Number.isInteger(assetId) || !verifyMediaSignature(assetId, exp, sig)) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId }, select: { video_cesta: true } });
  if (!asset?.video_cesta || !fs.existsSync(asset.video_cesta)) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  return streamFile(asset.video_cesta, request.headers.get('range'));
}
