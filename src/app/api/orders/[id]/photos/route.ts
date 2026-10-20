import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const orderId = parseInt(resolvedParams.id);
    if (isNaN(orderId)) {
      return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
    }

    const photos = await prisma.fotka.findMany({
      where: { zakazka_id: orderId },
      orderBy: { orderIndex: 'asc' }
    });

    return NextResponse.json({ photos });
  } catch (error) {
    return NextResponse.json({ error: 'Chyba při načítání fotek' }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const orderId = parseInt(resolvedParams.id);
    if (isNaN(orderId)) {
      return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
    }

    const formData = await request.formData();
    const files = formData.getAll('files') as File[];

    if (!files || files.length === 0) {
      return NextResponse.json({ error: 'Nebyly vybrány žádné soubory' }, { status: 400 });
    }

    // Zkontrolujeme existující počet fotek (limit 20)
    const existingCount = await prisma.fotka.count({ where: { zakazka_id: orderId } });
    if (existingCount + files.length > 25) {
      return NextResponse.json({ error: 'Limit 20 fotek byl překročen' }, { status: 400 });
    }

    // Cesta do public/uploads/orders/[orderId] bez hardcoded OS cest
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'orders', orderId.toString());
    await fs.mkdir(uploadDir, { recursive: true });

    const createdPhotos = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);

      // Přípona a bezpečný název
      const origExt = path.extname(file.name).toLowerCase() || '.jpg';
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(origExt) ? origExt : '.jpg';
      const uniqueId = crypto.randomUUID().slice(0, 12);
      const filename = `photo_${Date.now()}_${uniqueId}${safeExt}`;
      const filePath = path.join(uploadDir, filename);

      await fs.writeFile(filePath, buffer);

      const publicUrl = `/uploads/orders/${orderId}/${filename}`;
      const newIndex = existingCount + i;
      const defaultRole = newIndex === 0 ? 'titulni' : newIndex === 1 ? 'cifernik' : newIndex === 2 ? 'strojek' : 'detail';

      const photo = await prisma.fotka.create({
        data: {
          zakazka_id: orderId,
          url_cesta: publicUrl,
          orderIndex: newIndex,
          typ: defaultRole
        }
      });
      createdPhotos.push(photo);
    }

    return NextResponse.json({ success: true, count: createdPhotos.length, photos: createdPhotos });
  } catch (error: any) {
    console.error('Upload photos error:', error);
    return NextResponse.json({ error: 'Nahrávání selhalo: ' + error.message }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const orderId = parseInt(resolvedParams.id);
    if (isNaN(orderId)) {
      return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
    }
    const body = await request.json();

    // Reorder array: [{ id: 12, orderIndex: 0, typ: 'titulni' }, ...]
    if (Array.isArray(body.photos)) {
      for (const item of body.photos) {
        await prisma.fotka.update({
          where: { id: item.id },
          data: {
            orderIndex: item.orderIndex,
            typ: item.typ
          }
        });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'Neplatný formát dat' }, { status: 400 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { searchParams } = new URL(request.url);
    const photoId = searchParams.get('photoId');

    if (!photoId) {
      return NextResponse.json({ error: 'Chybí photoId' }, { status: 400 });
    }

    const parsedPhotoId = parseInt(photoId);
    if (isNaN(parsedPhotoId)) {
      return NextResponse.json({ error: 'Neplatné photoId' }, { status: 400 });
    }

    const photo = await prisma.fotka.findUnique({
      where: { id: parsedPhotoId }
    });

    if (photo) {
      // Smazání souboru z disku pokud existuje - bezpečné na Windows i Mac
      try {
        const cleanRelPath = photo.url_cesta.replace(/^[/\\]+/, '');
        const fullDiskPath = path.join(process.cwd(), 'public', ...cleanRelPath.split(/[/\\]/));
        await fs.unlink(fullDiskPath);
      } catch (e) {}

      await prisma.fotka.delete({
        where: { id: parsedPhotoId }
      });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
