import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { nextPhotoSlot } from '@/lib/photoSlot';
import { syncToWeb } from '@/lib/eshopSync';
import { isRequestAuthorized } from '@/lib/auth';
import { MAX_PHOTO_BYTES, PHOTO_EXT, UploadError, randomName, safeExtension } from '@/lib/uploads';

// Routa je mimo proxy (kvůli limitu těla 10 MB), proto se přihlášení ověřuje v každé metodě.
const MAX_PHOTOS = 40;
const unauthorized = () => NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });

/** Fotky se promítnou na web na pozadí (neblokuje dílnu). */
const syncWeb = () => { syncToWeb().catch(err => console.error('[SYNC TRIGGER]', err)); };

async function orderIdFrom(params: Promise<{ id: string }>) {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isRequestAuthorized(request)) return unauthorized();
  const orderId = await orderIdFrom(params);
  if (!orderId) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
  const photos = await prisma.fotka.findMany({ where: { zakazka_id: orderId }, orderBy: { orderIndex: 'asc' } });
  return NextResponse.json({ photos });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isRequestAuthorized(request)) return unauthorized();
  const orderId = await orderIdFrom(params);
  if (!orderId) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

  const written: string[] = [];
  try {
    const order = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new UploadError('Zakázka nenalezena', 404);

    const files = (await request.formData()).getAll('files').filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new UploadError('Nebyly vybrány žádné soubory');

    const existingCount = await prisma.fotka.count({ where: { zakazka_id: orderId } });
    if (existingCount + files.length > MAX_PHOTOS) {
      throw new UploadError(`Zakázka může mít nejvýše ${MAX_PHOTOS} fotek (teď ${existingCount}).`);
    }

    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'orders', String(orderId));
    await fs.mkdir(uploadDir, { recursive: true });

    // Nejdřív validace všech souborů, ať se neuloží půlka dávky.
    const prepared = files.map(file => {
      if (file.size > MAX_PHOTO_BYTES) throw new UploadError(`${file.name}: překračuje ${MAX_PHOTO_BYTES / 1024 / 1024} MB`, 413);
      return { file, filename: randomName('photo', safeExtension(file.name, PHOTO_EXT)) };
    });

    // Soubor musí být opravdu obrázek. HEIC z iPhonu knihovna číst neumí, ten se jen uloží.
    for (const { file, filename } of prepared) {
      if (/\.hei[cf]$/i.test(filename)) continue;
      const readable = await sharp(Buffer.from(await file.arrayBuffer())).metadata().then(m => Boolean(m.width), () => false);
      if (!readable) throw new UploadError(`${file.name}: soubor není čitelná fotka`);
    }

    const created = [];
    for (const { file, filename } of prepared) {
      const filePath = path.join(uploadDir, filename);
      await fs.writeFile(filePath, Buffer.from(await file.arrayBuffer()));
      written.push(filePath);
      created.push(await prisma.fotka.create({
        data: {
          zakazka_id: orderId,
          url_cesta: `/uploads/orders/${orderId}/${filename}`,
          ...(await nextPhotoSlot(orderId)),
        },
      }));
    }
    syncWeb();
    return NextResponse.json({ success: true, count: created.length, photos: created });
  } catch (error) {
    // Uklidit soubory, ke kterým nevznikl záznam v DB.
    const known = new Set((await prisma.fotka.findMany({ where: { zakazka_id: orderId }, select: { url_cesta: true } })).map(f => path.basename(f.url_cesta)));
    await Promise.all(written.filter(p => !known.has(path.basename(p))).map(p => fs.unlink(p).catch(() => {})));
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Upload photos error:', error);
    return NextResponse.json({ error: 'Nahrávání selhalo' }, { status: 500 });
  }
}

/** Přeřazení / změna role fotek: { photos: [{ id, orderIndex, typ }] } */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isRequestAuthorized(request)) return unauthorized();
  const orderId = await orderIdFrom(params);
  if (!orderId) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.photos)) return NextResponse.json({ error: 'Neplatný formát dat' }, { status: 400 });

  const items = body.photos as { id: unknown; orderIndex: unknown; typ: unknown }[];
  if (items.some(i => !Number.isInteger(i.id) || !Number.isInteger(i.orderIndex))) {
    return NextResponse.json({ error: 'Každá fotka potřebuje číselné id a orderIndex' }, { status: 400 });
  }
  try {
    await prisma.$transaction(items.map(i => prisma.fotka.update({
      // where na id + zakázku: nelze přeřadit fotku cizí zakázky
      where: { id: i.id as number, zakazka_id: orderId },
      data: { orderIndex: i.orderIndex as number, typ: typeof i.typ === 'string' ? i.typ : undefined },
    })));
    syncWeb();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Reorder photos error:', error);
    return NextResponse.json({ error: 'Přeřazení fotek selhalo' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isRequestAuthorized(request)) return unauthorized();
  const orderId = await orderIdFrom(params);
  const photoId = Number(new URL(request.url).searchParams.get('photoId'));
  if (!orderId || !Number.isInteger(photoId) || photoId <= 0) {
    return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  }

  const photo = await prisma.fotka.findFirst({ where: { id: photoId, zakazka_id: orderId } });
  if (!photo) return NextResponse.json({ error: 'Fotka nenalezena' }, { status: 404 });

  await prisma.fotka.delete({ where: { id: photoId } });
  const uploadsRoot = path.join(process.cwd(), 'public', 'uploads');
  const diskPath = path.join(process.cwd(), 'public', ...photo.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
  if (!path.relative(uploadsRoot, diskPath).startsWith('..')) {
    await fs.unlink(diskPath).catch(() => {});
  }
  syncWeb();
  return NextResponse.json({ success: true });
}
