import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { syncToWeb } from '@/lib/eshopSync';
import { OrderUpdateSchema } from '@/lib/zodSchemas';
import { checkMarginRisk } from '@/lib/marginGuardian';
import { handleStateTransitionTriggers } from '@/lib/orderEvents';
import { canTransition, normalizeOrderState, ORDER_STATES } from '@/lib/orderStates';
import { parseTimegrapher } from '@/lib/protocol';
import fsPromises from 'fs/promises';
import path from 'path';

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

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

    if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
    return NextResponse.json(order);
  } catch (error) {
    console.error('Error fetching order:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst zakázku' }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    let rawBody: Record<string, unknown>;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });
    }
    const { eshop_image_base64, ...bodyFields } = rawBody;

    // 1. Validace (neznámá pole se zahodí)
    const parsed = OrderUpdateSchema.safeParse(bodyFields);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map(i => i.path.join('.')))].join(', ');
      return NextResponse.json({ error: `Neplatná data v polích: ${fields}` }, { status: 400 });
    }
    // Prisma typy se se Zod výstupem nepotkávají 1:1 (datumy, JSON) — konverze níže.
    const data: Record<string, unknown> = { ...parsed.data };

    for (const key of ['deadline', 'prijato_kdy', 'dokonceno_kdy', 'eshop_publikovano_kdy'] as const) {
      if (data[key]) {
        const d = new Date(data[key] as string);
        if (isNaN(d.getTime())) return NextResponse.json({ error: `Neplatné datum v poli ${key}` }, { status: 400 });
        data[key] = d;
      }
    }
    for (const key of ['timegrapher_in', 'timegrapher_out'] as const) {
      if (data[key] && typeof data[key] !== 'string') data[key] = JSON.stringify(data[key]);
    }

    const existingOrder = await prisma.zakazka.findUnique({ where: { id } });
    if (!existingOrder) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });

    // 2. Stav: normalizace + pravidla přechodů
    if (data.stav !== undefined) {
      const target = normalizeOrderState(data.stav);
      if (!target) {
        return NextResponse.json({ error: `Neznámý stav „${String(data.stav)}". Povolené: ${ORDER_STATES.join(', ')}` }, { status: 400 });
      }
      const check = canTransition(existingOrder.stav, target);
      if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 409 });
      data.stav = target;
    }
    const prevState = normalizeOrderState(existingOrder.stav) ?? existingOrder.stav;
    const finalState = { ...existingOrder, ...data } as typeof existingOrder;
    const stateChanged = data.stav !== undefined && data.stav !== prevState;

    // 3. Hotovo = vystavení protokolu → musí být kompletní skutečná data
    if (data.stav === 'Hotovo' && stateChanged) {
      const missing: string[] = [];
      if (!finalState.serial_number?.trim()) missing.push('Výrobní číslo (Serial No.)');
      if (!finalState.kalibr?.trim()) missing.push('Kalibr strojku');
      if (!finalState.material_pouzdra?.trim()) missing.push('Materiál pouzdra');
      if (!finalState.diagnostika || finalState.diagnostika.trim().length < 5) missing.push('Diagnostika a servisní práce');
      if (parseTimegrapher(finalState.timegrapher_out).length === 0) missing.push('Výstupní měření vibrografu (alespoň 1 poloha)');

      if (missing.length > 0) {
        return NextResponse.json({
          error: `Pro vystavení servisního protokolu chybí povinné údaje: ${missing.join(', ')}`,
          missingFields: missing
        }, { status: 400 });
      }
      if (!data.dokonceno_kdy) data.dokonceno_kdy = new Date();
    }

    // 4. Na prodej: e-shop potřebuje alespoň popis. Nevymýšlíme velikost ani ciferník.
    if (data.stav === 'Na prodej' && !finalState.eshop_popis_cs?.trim()) {
      data.eshop_popis_cs = `${finalState.znacka} ${finalState.model || ''}`.trim();
    }

    // 5. Fotka pro e-shop (nepovinné, nikdy neblokuje uložení)
    if (typeof eshop_image_base64 === 'string' && eshop_image_base64) {
      try {
        const base64Data = eshop_image_base64.replace(/^data:image\/\w+;base64,/, '');
        const targetDir = path.join(process.cwd(), '..', 'AurivonWeb', 'assets', 'img', 'watches');
        await fsPromises.mkdir(targetDir, { recursive: true });
        await fsPromises.writeFile(path.join(targetDir, `watch_${id}.jpg`), base64Data, 'base64');
      } catch (err) {
        console.warn('[SYNC] Fotku pro AurivonWeb se nepodařilo uložit:', err);
      }
    }

    // 6. Margin Guardian (neblokující)
    try {
      await checkMarginRisk(id, finalState.znacka, finalState.model, finalState.cena_odhad, finalState.cena_prace);
    } catch (riskErr) {
      console.warn('[MARGIN] Margin check warning:', riskErr);
    }

    if (data.stav === 'Na prodej' && stateChanged && !existingOrder.eshop_publikovano_kdy) {
      data.eshop_publikovano_kdy = new Date();
    }

    // 7. Uložení
    const order = await prisma.zakazka.update({ where: { id }, data: data as Prisma.ZakazkaUpdateInput });

    // 8. Sekundární FSM (marketing) — nikdy neblokuje dílnu
    if (stateChanged) {
      handleStateTransitionTriggers(id, prevState, order.stav, order).catch((triggerErr) => {
        console.warn('[FSM] Non-blocking state transition error:', triggerErr);
      });
    }

    // 9. E-shop sync — při změně stavu z/do prodejních stavů nebo úpravě prodávané položky
    const saleStates = ['Na prodej', 'Prodano'];
    if (saleStates.includes(order.stav) || (stateChanged && saleStates.includes(prevState))) {
      syncToWeb().catch((e) => console.warn('[SYNC] Failed eshop sync (non-blocking):', e));
    }

    return NextResponse.json(order);
  } catch (error) {
    console.error('Error updating order:', error);
    return NextResponse.json({ error: 'Uložení zakázky selhalo (chyba serveru)' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({ where: { id }, select: { zakaznik_id: true, stav: true } });
    if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });

    await prisma.$transaction(async (tx) => {
      await tx.zakazkaDil.deleteMany({ where: { zakazka_id: id } });
      await tx.fotka.deleteMany({ where: { zakazka_id: id } });
      await tx.orderEvent.deleteMany({ where: { zakazka_id: id } });
      await tx.marketingAsset.deleteMany({ where: { zakazka_id: id } });
      await tx.zakazka.delete({ where: { id } });
      // Prázdný záznam zákazníka (bez kontaktu) by po smazání zůstal osiřelý.
      // Zákazníka s kontaktem ponecháme — je to adresář, ne příslušenství zakázky.
      const remaining = await tx.zakazka.count({ where: { zakaznik_id: order.zakaznik_id } });
      if (remaining === 0) {
        await tx.zakaznik.deleteMany({
          where: { id: order.zakaznik_id, email: null, telefon: null, ig_handle: null, poznamka: null },
        });
      }
    });

    if (['Na prodej', 'Prodano'].includes(normalizeOrderState(order.stav) ?? '')) {
      syncToWeb().catch((e) => console.warn('[SYNC] Failed eshop sync after delete:', e));
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting order:', error);
    return NextResponse.json({ error: 'Smazání zakázky selhalo' }, { status: 500 });
  }
}
