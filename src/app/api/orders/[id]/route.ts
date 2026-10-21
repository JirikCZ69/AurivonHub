import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { syncToWeb } from '@/lib/eshopSync';
import { OrderUpdateSchema } from '@/lib/zodSchemas';
import { checkMarginRisk } from '@/lib/marginGuardian';
import { handleStateTransitionTriggers } from '@/lib/orderEvents';
import fsPromises from 'fs/promises';
import path from 'path';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = parseInt(resolvedParams.id);
    if (isNaN(id)) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({
      where: { id },
      include: {
        zakaznik: true,
        fotky: true,
        dily: { include: { dil: true } },
        udalosti: { orderBy: { vytvoreno: 'desc' }, take: 20 },
        marketing_assets: { orderBy: { vytvoreno_kdy: 'desc' } }
      }
    });

    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    return NextResponse.json(order);
  } catch (error) {
    console.error('Error fetching order:', error);
    return NextResponse.json({ error: 'Failed to fetch order' }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = parseInt(resolvedParams.id);
    if (isNaN(id)) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
    const rawBody = await request.json();

    // Remove immutable/relational fields from body before parsing
    const { id: _id, vytvoreno, upraveno, zakaznik, fotky, dily, eshop_image_base64, ...bodyFields } = rawBody;

    // 1. Image Saving (Graceful if external web folder is missing)
    if (eshop_image_base64) {
      try {
        const base64Data = eshop_image_base64.replace(/^data:image\/\w+;base64,/, '');
        const targetDir = path.join(process.cwd(), '..', 'AurivonWeb', 'assets', 'img', 'watches');
        await fsPromises.mkdir(targetDir, { recursive: true });
        const imagePath = path.join(targetDir, `watch_${id}.jpg`);
        await fsPromises.writeFile(imagePath, base64Data, 'base64');
      } catch (err) {
        console.warn('[SYNC] Warning: Could not sync image to external AurivonWeb assets:', err);
      }
    }

    // 2. Strict Zod Validation & Parsing
    let data;
    try {
      data = OrderUpdateSchema.parse(bodyFields);
    } catch (zodError) {
      console.error('[VALIDATION] Zod Error:', zodError);
      return NextResponse.json({ error: 'Neplatná data (validace selhala)' }, { status: 400 });
    }

    // Convert dates
    if (data.deadline) data.deadline = new Date(data.deadline);
    if (data.prijato_kdy) data.prijato_kdy = new Date(data.prijato_kdy);
    if (data.dokonceno_kdy) data.dokonceno_kdy = new Date(data.dokonceno_kdy);
    if (data.eshop_publikovano_kdy) data.eshop_publikovano_kdy = new Date(data.eshop_publikovano_kdy);

    delete (data as any).prijato_datum;
    delete (data as any).dokonceno_datum;
    delete (data as any).predano_datum;

    // Stringify JSONs if needed
    if (data.timegrapher_in && typeof data.timegrapher_in !== 'string') {
      data.timegrapher_in = JSON.stringify(data.timegrapher_in);
    }
    if (data.timegrapher_out && typeof data.timegrapher_out !== 'string') {
      data.timegrapher_out = JSON.stringify(data.timegrapher_out);
    }

    const existingOrder = await prisma.zakazka.findUnique({ where: { id } });
    if (!existingOrder) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    const finalState = { ...existingOrder, ...data };

    // 3. Status Validations (E-Shop / Hotovo)
    if (data.stav === 'Na prodej') {
      // Auto-fill fallback values if missing so save is never blocked
      if (!data.eshop_popis_cs && !finalState.eshop_popis_cs) {
        data.eshop_popis_cs = `Originální hodinky ${finalState.znacka} ${finalState.model || ''}. Po kompletním odborném servisu v ateliéru Aurivon, připraveno pro nového majitele.`;
      }
      if (!data.eshop_velikost && !finalState.eshop_velikost) {
        data.eshop_velikost = finalState.material_pouzdra || '38 mm';
      }
      if (!data.eshop_cifernik_cs && !finalState.eshop_cifernik_cs) {
        data.eshop_cifernik_cs = 'Původní ciferník';
      }
    }

    if (data.stav === 'Hotovo' || data.stav === 'Dokončeno') {
      // Protocol Validation: Must have all critical fields to generate official service certificate
      const missing: string[] = [];
      if (!finalState.serial_number || !finalState.serial_number.trim()) missing.push('Výrobní číslo (Serial No.)');
      if (!finalState.kalibr || !finalState.kalibr.trim()) missing.push('Kalibr strojku');
      if (!finalState.material_pouzdra || !finalState.material_pouzdra.trim()) missing.push('Materiál pouzdra');
      if (!finalState.diagnostika || finalState.diagnostika.trim().length < 5) missing.push('Diagnostika a servisní práce');

      let hasTg = false;
      const tgStr = finalState.timegrapher_out || finalState.timegrapher_in;
      if (tgStr) {
        try {
          const parsed = typeof tgStr === 'string' ? JSON.parse(tgStr) : tgStr;
          hasTg = Object.values(parsed).some((pos: any) => 
            (pos?.d && String(pos.d).trim() !== '') || 
            (pos?.a && String(pos.a).trim() !== '') || 
            (pos?.b && String(pos.b).trim() !== '')
          );
        } catch {}
      }
      if (!hasTg) missing.push('Měření vibrografu (alespoň 1 poloha)');

      if (missing.length > 0) {
        return NextResponse.json({
          error: `Pro vystavení servisního protokolu chybí povinné údaje: ${missing.join(', ')}`,
          missingFields: missing
        }, { status: 400 });
      }

      if (!data.dokonceno_kdy) data.dokonceno_kdy = new Date();
    }

    // 4. Margin Guardian (Non-blocking)
    try {
      await checkMarginRisk(id, finalState.znacka, finalState.model, finalState.cena_odhad, finalState.cena_prace);
    } catch (riskErr) {
      console.warn('[MARGIN] Margin check warning:', riskErr);
    }

    // 5. Save Order
    const order = await prisma.zakazka.update({
      where: { id },
      data,
    });

    // 5b. Dual State Machine: Trigger Event Logging & Marketing Queue
    if (data.stav && data.stav !== existingOrder.stav) {
      handleStateTransitionTriggers(id, existingOrder.stav, data.stav, order).catch((triggerErr) => {
        console.warn('[FSM] Non-blocking state transition error:', triggerErr);
      });
    }
    
    // 6. E-shop Sync
    if (order.stav === 'Na prodej' || order.stav === 'Prodano' || order.stav === 'Prodáno') {
        if (order.stav === 'Na prodej' && !order.eshop_publikovano_kdy) {
             await prisma.zakazka.update({ where: { id: order.id }, data: { eshop_publikovano_kdy: new Date() }});
        }
        try {
            await syncToWeb();
        } catch (e) {
            console.warn('[SYNC] Failed eshop sync (non-blocking):', e);
        }
    }

    return NextResponse.json(order);
  } catch (error) {
    console.error('Error updating order:', error);
    return NextResponse.json({ error: 'Failed to update order (System Error)' }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = parseInt(resolvedParams.id);
    if (isNaN(id)) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    // Safely delete all related records in a transaction to prevent foreign key errors
    await prisma.$transaction([
      prisma.zakazkaDil.deleteMany({ where: { zakazka_id: id } }),
      prisma.fotka.deleteMany({ where: { zakazka_id: id } }),
      prisma.orderEvent.deleteMany({ where: { zakazka_id: id } }),
      prisma.marketingAsset.deleteMany({ where: { zakazka_id: id } }),
      prisma.zakazka.delete({ where: { id } }),
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting order:', error);
    return NextResponse.json({ error: 'Failed to delete order' }, { status: 500 });
  }
}
