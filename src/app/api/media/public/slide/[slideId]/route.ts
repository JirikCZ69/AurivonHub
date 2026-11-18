import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import prisma from '@/lib/prisma';
import { verifyMediaSignature } from '@/lib/instagram';
import { currentSlides, diskPath, parseCarouselJson } from '@/lib/carousel';
import { streamFile } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Veřejný, časově omezený a podepsaný odkaz na slide carouselu — jen pro Instagram API.
 * slideId = assetId × 100 + pořadí slidu. Bez platného podpisu 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slideId: string }> }) {
  const slideId = Number((await params).slideId);
  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  if (!Number.isInteger(slideId) || !verifyMediaSignature(slideId, exp, sig, 'slide')) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  const assetId = Math.floor(slideId / 100);
  const index = slideId % 100;
  const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId }, select: { kandidati_json: true } });
  const cj = parseCarouselJson(asset?.kandidati_json);
  const url = currentSlides(cj, cj.photoIds ?? [])?.[index];
  if (!url || !fs.existsSync(diskPath(url))) return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  return streamFile(diskPath(url), request.headers.get('range'));
}
