import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import prisma from '@/lib/prisma';
import { verifyMediaSignature } from '@/lib/instagram';
import { streamFile, isInside } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const execFileAsync = promisify(execFile);

/**
 * Instagram API bere na výšku nejvýš 4:5 (iPhone fotky jsou 3:4 → chyba „aspect ratio“).
 * Carousel proto dostává jednotný středový ořez 1080×1350 (JPEG), uložený vedle originálu v ig/.
 */
async function instagramCrop(original: string): Promise<string> {
  const dir = path.join(path.dirname(original), 'ig');
  const out = path.join(dir, `${path.parse(original).name}_4x5.jpg`);
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(original).mtimeMs) return out;
  fs.mkdirSync(dir, { recursive: true });
  await execFileAsync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', original,
    '-vf', 'scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350',
    '-map_metadata', '-1', '-q:v', '2', '-frames:v', '1', out,
  ], { timeout: 60_000 });
  return out;
}

/**
 * Veřejný, časově omezený a podepsaný odkaz na fotku zakázky — jen pro Instagram API
 * (carousel si fotky stahuje sám). Vydává ořez 4:5. Bez platného podpisu 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ photoId: string }> }) {
  const photoId = Number((await params).photoId);
  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  if (!Number.isInteger(photoId) || !verifyMediaSignature(photoId, exp, sig, 'photo')) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  const photo = await prisma.fotka.findUnique({ where: { id: photoId }, select: { url_cesta: true } });
  if (!photo) return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });

  const publicDir = path.join(process.cwd(), 'public');
  const diskPath = path.join(publicDir, ...photo.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
  if (!isInside(publicDir, diskPath) || !fs.existsSync(diskPath)) {
    return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });
  }
  try {
    return streamFile(await instagramCrop(diskPath), request.headers.get('range'));
  } catch (err) {
    console.error('[media/public/photo] ořez selhal', err);
    return NextResponse.json({ error: 'Fotku se nepodařilo připravit' }, { status: 500 });
  }
}
