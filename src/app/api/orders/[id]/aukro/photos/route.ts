import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import prisma from '@/lib/prisma';
import { buildAukroListing } from '@/lib/aukro';
import { buildZip } from '@/lib/zip';
import { publicJpeg } from '@/lib/publicPhoto';
import { isInside } from '@/lib/videoStream';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const contentDisposition = (name: string) =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

const jpgName = (name: string) => name.replace(/\.[a-z]+$/i, '.jpg');

/**
 * Fotky pro inzerát: celý ZIP v pořadí jako v galerii (01_…, 02_…), nebo ?photo=<id> jednotlivě.
 * Na iPhonu se ZIP uloží do Souborů (klepnutím se rozbalí), jednotlivá fotka jde rovnou uložit / nahrát.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const o = await prisma.zakazka.findUnique({ where: { id }, include: { fotky: true } });
  if (!o) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
  const { photos } = buildAukroListing(o);
  if (!photos.length) return NextResponse.json({ error: 'Zakázka nemá fotky' }, { status: 404 });

  const publicDir = path.join(process.cwd(), 'public');
  const read = async (url: string) => {
    const p = path.join(publicDir, ...url.replace(/^[/\\]+/, '').split(/[/\\]/));
    if (!isInside(publicDir, p)) throw new Error('mimo public');
    // Bez EXIF a GPS: fotky jdou do veřejného inzerátu.
    return { data: await publicJpeg(p, 4000), mtime: (await fs.stat(p)).mtime };
  };

  const one = new URL(request.url).searchParams.get('photo');
  try {
    if (one) {
      const ph = photos.find(p => String(p.id) === one);
      if (!ph) return NextResponse.json({ error: 'Fotka nenalezena' }, { status: 404 });
      const { data } = await read(ph.url);
      return new NextResponse(new Uint8Array(data), {
        headers: { 'Content-Type': 'image/jpeg', 'Content-Disposition': contentDisposition(jpgName(ph.name)), 'Cache-Control': 'no-store' },
      });
    }
    const files: { name: string; data: Buffer; mtime: Date }[] = [];
    for (const ph of photos) {
      try { files.push({ name: jpgName(ph.name), ...(await read(ph.url)) }); } catch { /* chybějící soubor na disku přeskočit */ }
    }
    if (!files.length) return NextResponse.json({ error: 'Soubory fotek na disku chybí' }, { status: 404 });
    const zip = buildZip(files);
    const base = photos[0].name.replace(/^\d+_/, '').replace(/\.[a-z]+$/i, '');
    return new NextResponse(new Uint8Array(zip), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': contentDisposition(`${base}_fotky.zip`),
        'Content-Length': String(zip.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('[Listing photos]', err);
    return NextResponse.json({ error: 'Fotky se nepodařilo připravit' }, { status: 500 });
  }
}
