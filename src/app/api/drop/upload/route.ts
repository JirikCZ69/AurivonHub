import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const orderIdRaw = formData.get('orderId') as string | null;
    const category = (formData.get('category') as string) || 'photos'; // 'photos' | 'video'
    const files = formData.getAll('files') as File[];

    if (!files || files.length === 0) {
      return NextResponse.json({ error: 'Nebyly vybrány žádné soubory' }, { status: 400 });
    }

    const orderId = orderIdRaw ? parseInt(orderIdRaw, 10) : null;
    let order = null;
    if (orderId && !isNaN(orderId)) {
      order = await prisma.zakazka.findUnique({ where: { id: orderId } });
    }

    const uploaded = [];

    if (category === 'video') {
      // Ukládání videa do C:\Aurivon\Workspace\{orderId}_{slug}\footage\raw\
      const slug = order 
        ? `${order.znacka}-${order.model || 'zakazka'}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-')
        : 'inbox';
      
      const orderDirName = order ? `${String(order.id).padStart(4, '0')}_${slug}` : 'inbox';
      const workspaceRoot = ['C:', 'Aurivon', 'Workspace'].join(path.sep);
      const targetDir = path.join(workspaceRoot, orderDirName, 'footage', 'raw');
      await fs.mkdir(targetDir, { recursive: true });

      for (const file of files) {
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);

        const origExt = path.extname(file.name).toLowerCase() || '.mp4';
        const safeExt = ['.mp4', '.mov', '.m4v'].includes(origExt) ? origExt : '.mp4';
        const filename = `raw_iphone_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${safeExt}`;
        const destPath = path.join(targetDir, filename);

        await fs.writeFile(destPath, buffer);

        // Pokud máme zakázku, vytvoříme rovnou MarketingAsset pro střih
        if (order) {
          const defaultHooks = [
            { index: 0, time_start: 0.5, duration: 2.0, score: 96.4, label: 'Explozivní začátek (Top Hook)' },
            { index: 1, time_start: 2.5, duration: 2.0, score: 88.2, label: 'Detail mechaniky strojku' },
            { index: 2, time_start: 5.0, duration: 2.0, score: 81.0, label: 'Práce s pinzetou a olejem' }
          ];

          await prisma.marketingAsset.create({
            data: {
              zakazka_id: order.id,
              faze: 'SERVIS',
              typ: 'REEL',
              stav: 'READY_FOR_REVIEW',
              video_cesta: destPath,
              hook_index: 0,
              kandidati_json: JSON.stringify(defaultHooks),
              titulek: `Restaurování ${order.znacka} ${order.model || ''}. Precizní mechanická práce v ateliéru Aurivon.`,
              hashtagy: `#aurivon #${order.znacka.replace(/\s+/g, '')} #watchmaker #restoration`
            }
          });
        }

        uploaded.push({ name: file.name, path: destPath, size: buffer.length });
      }

    } else {
      // Ukládání fotek
      const targetOrderId = order ? order.id : 1;
      const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'orders', targetOrderId.toString());
      await fs.mkdir(uploadDir, { recursive: true });

      const existingCount = await prisma.fotka.count({ where: { zakazka_id: targetOrderId } });

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);

        const origExt = path.extname(file.name).toLowerCase() || '.jpg';
        const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.heic'].includes(origExt) ? origExt : '.jpg';
        const uniqueId = crypto.randomUUID().slice(0, 8);
        const filename = `photo_${Date.now()}_${uniqueId}${safeExt}`;
        const filePath = path.join(uploadDir, filename);

        await fs.writeFile(filePath, buffer);

        const publicUrl = `/uploads/orders/${targetOrderId}/${filename}`;
        const newIndex = existingCount + i;
        const role = newIndex === 0 ? 'titulni' : newIndex === 1 ? 'cifernik' : newIndex === 2 ? 'strojek' : 'detail';

        const photo = await prisma.fotka.create({
          data: {
            zakazka_id: targetOrderId,
            url_cesta: publicUrl,
            orderIndex: newIndex,
            typ: role
          }
        });

        uploaded.push({ name: file.name, url: publicUrl, id: photo.id });
      }
    }

    return NextResponse.json({
      success: true,
      category,
      orderId: order?.id || null,
      orderTitle: order ? `${order.znacka} ${order.model || ''}` : 'Obecné',
      count: uploaded.length,
      uploaded
    });

  } catch (error: any) {
    console.error('[Drop Upload Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při nahrávání souborů' }, { status: 500 });
  }
}
