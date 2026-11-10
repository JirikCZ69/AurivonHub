import { NextRequest, NextResponse } from 'next/server';
import path from 'path';
import prisma from '@/lib/prisma';
import { isRequestAuthorized } from '@/lib/auth';
import { recordOrderEvent } from '@/lib/orderEvents';
import { orderFolder } from '@/lib/workspace';
import {
  MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, PHOTO_EXT, UploadError, VIDEO_EXT, randomName, safeExtension, streamBodyToFile,
} from '@/lib/uploads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * iPhone Drop — nahrání JEDNOHO souboru jako surové tělo požadavku (streamováno na disk).
 * PUT /api/drop/upload?orderId=14&category=photos|video&name=IMG_0001.MOV
 *
 * Tato routa je mimo proxy (limit 10 MB), přihlášení se ověřuje tady.
 */
export async function PUT(request: NextRequest) {
  if (!isRequestAuthorized(request)) return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });

  const sp = request.nextUrl.searchParams;
  const orderId = Number(sp.get('orderId'));
  const category = sp.get('category') === 'video' ? 'video' : 'photos';
  const name = sp.get('name') || '';

  try {
    if (!Number.isInteger(orderId) || orderId <= 0) throw new UploadError('Vyberte zakázku, ke které soubor patří.');
    const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
    if (!order) throw new UploadError(`Zakázka #${orderId} neexistuje`, 404);

    const declared = Number(request.headers.get('content-length'));
    const max = category === 'video' ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
    if (declared > max) throw new UploadError(`Soubor překračuje limit ${Math.round(max / 1024 / 1024)} MB`, 413);

    if (category === 'video') {
      const ext = safeExtension(name, VIDEO_EXT);
      const dir = path.join(orderFolder(order, true)!, 'footage', 'raw');
      const dest = path.join(dir, randomName('raw_iphone', ext));
      const size = await streamBodyToFile(request.body, dest, max);

      // Surové záběry NEJSOU hotový Reel: podklad čeká na střih (bez video_cesta, bez vymyšlených hooků).
      const existing = await prisma.marketingAsset.findFirst({
        where: { zakazka_id: order.id, typ: 'REEL', stav: { in: ['PENDING', 'FAILED', 'READY_FOR_REVIEW'] } },
        orderBy: { id: 'desc' },
      });
      if (!existing) {
        await prisma.marketingAsset.create({
          data: { zakazka_id: order.id, faze: 'SERVIS', typ: 'REEL', stav: 'PENDING', titulek: `${order.znacka} ${order.model || ''}`.trim() },
        });
      }
      await recordOrderEvent(order.id, 'VIDEO_INGESTED', null, null, { file: path.basename(dest), size });
      return NextResponse.json({ success: true, category, orderId: order.id, size, path: dest });
    }

    // Fotky → public/uploads/orders/<id>/
    const count = await prisma.fotka.count({ where: { zakazka_id: order.id } });
    if (count >= 40) throw new UploadError('Zakázka už má 40 fotek (limit).');
    const ext = safeExtension(name, PHOTO_EXT);
    const filename = randomName('photo', ext);
    const dest = path.join(process.cwd(), 'public', 'uploads', 'orders', String(order.id), filename);
    const size = await streamBodyToFile(request.body, dest, max);

    const role = count === 0 ? 'titulni' : count === 1 ? 'cifernik' : count === 2 ? 'strojek' : 'detail';
    const photo = await prisma.fotka.create({
      data: { zakazka_id: order.id, url_cesta: `/uploads/orders/${order.id}/${filename}`, orderIndex: count, typ: role },
    });
    return NextResponse.json({ success: true, category, orderId: order.id, size, photo });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[Drop Upload Error]', error);
    return NextResponse.json({ error: 'Nahrávání selhalo (chyba serveru)' }, { status: 500 });
  }
}
