import { NextResponse } from 'next/server';
import { newTrackingToken } from '@/lib/trackingToken';
import type { Prisma } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import { syncToWeb } from '@/lib/eshopSync';
import { inputError, OrderUpdateSchema } from '@/lib/zodSchemas';
import { handleStateTransitionTriggers } from '@/lib/orderEvents';
import { canTransition, CLOSED_STATES, normalizeOrderState, ORDER_STATES } from '@/lib/orderStates';
import type { OrderStatus } from '@/types/domain';
import { eurRate } from '@/lib/cnb';
import { trackBaseUrl } from '@/lib/offers';
import { schedulePolish } from '@/lib/customerTexts';
import { radarSourceOf } from '@/lib/radar/bought';

const ORDER_INCLUDE = {
  zakaznik: true,
  fotky: { orderBy: { orderIndex: 'asc' } },
  dily: { include: { dil: true } },
  udalosti: { orderBy: { vytvoreno: 'desc' }, take: 20 },
  marketing_assets: { orderBy: { vytvoreno_kdy: 'desc' } },
} satisfies Prisma.ZakazkaInclude;

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({ where: { id }, include: ORDER_INCLUDE });

    if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
    // Flip koupený přes Watch Radar: odkaz na inzerát a odhad radaru (null = nevznikl z radaru).
    const radar = order.typ_zakazky === 'Flip' ? await radarSourceOf(id).catch(() => null) : null;
    return NextResponse.json({ ...order, trackBase: trackBaseUrl(), radar });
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

    // 1. Validace (neznámá pole se zahodí)
    const parsed = OrderUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: inputError(parsed.error) }, { status: 400 });
    }
    // Prisma typy se se Zod výstupem nepotkávají 1:1 (datumy, JSON) — konverze níže.
    const data: Record<string, unknown> = { ...parsed.data };

    if (!data.prijato_kdy) delete data.prijato_kdy; // datum přijetí je povinné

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

    // 3. Hotovo = vystavení protokolu. Nic se nevyžaduje — protokol vypíše jen to, co v zakázce je.
    //    Datum dokončení dostane i zakázka, která Hotovo přeskočí (rovnou Předáno / Prodáno).
    if (stateChanged && !data.dokonceno_kdy && (data.stav === 'Hotovo' || (CLOSED_STATES.includes(data.stav as OrderStatus) && !existingOrder.dokonceno_kdy))) {
      data.dokonceno_kdy = new Date();
    }

    // 4. Na prodej: e-shop potřebuje alespoň popis. Nevymýšlíme velikost ani ciferník.
    if (data.stav === 'Na prodej' && !finalState.eshop_popis_cs?.trim()) {
      data.eshop_popis_cs = `${finalState.znacka} ${finalState.model || ''}`.trim();
    }

    // 5. Prodej: datum se zapíše při přepnutí na Prodáno (skutečný okamžik). Cena prodeje se NEdoplňuje —
    //    tu potvrdí hodinář (Profit AI ji do té doby ukazuje jako chybějící údaj).
    if (data.stav === 'Prodano' && stateChanged && !existingOrder.prodano_kdy && !data.prodano_kdy) {
      data.prodano_kdy = new Date();
    }
    // Prodej v EUR → kurz ČNB ke dni prodeje (neblokuje; bez kurzu se v přehledu ukáže jako chybějící).
    const mena = (data.prodano_mena ?? existingOrder.prodano_mena) as string | null;
    const kdy = (data.prodano_kdy ?? existingOrder.prodano_kdy) as Date | null;
    if (mena === 'EUR' && kdy && (data.prodano_mena !== undefined || data.prodano_kdy !== undefined || !existingOrder.prodano_kurz)) {
      try { data.prodano_kurz = await eurRate(kdy); } catch (e) { console.warn('[CNB] Kurz nedostupný:', e); }
    }
    if (data.prodano_mena === 'CZK') data.prodano_kurz = null;

    if (data.stav === 'Na prodej' && stateChanged && !existingOrder.eshop_publikovano_kdy) {
      data.eshop_publikovano_kdy = new Date();
    }

    // Token pro zákaznický servis. Při přepnutí na Flip zůstává (portál Flip nezobrazí), aby po návratu
    // na servis fungoval odkaz, který už zákazník má.
    const effectiveTyp = (data.typ_zakazky ?? existingOrder.typ_zakazky) as string | null;
    if (effectiveTyp !== 'Flip' && !existingOrder.trackingToken) data.trackingToken = newTrackingToken();

    // 6. Uložení
    //    Stav se mění jen z toho, který jsme ověřili: dvojklik ani souběh nespustí prodej dvakrát.
    const saved = await prisma.zakazka.updateMany({
      where: { id, ...(stateChanged ? { stav: existingOrder.stav } : {}) }, data: data as Prisma.ZakazkaUpdateManyMutationInput,
    });
    if (saved.count !== 1) return NextResponse.json({ error: 'Stav zakázky se mezitím změnil. Načtěte ji znovu.' }, { status: 409 });
    const order = await prisma.zakazka.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });

    // Texty pro zákazníka (diakritika, oslovení) — Gemini na pozadí, jen když se zdroj změnil
    schedulePolish(id);

    // 7. Sekundární FSM (marketing) — nikdy neblokuje dílnu
    if (stateChanged) {
      handleStateTransitionTriggers(id, prevState, order.stav, order).catch((triggerErr) => {
        console.warn('[FSM] Non-blocking state transition error:', triggerErr);
      });
    }

    // 8. Synchronizace e-shopu a sledování pro AurivonWeb
    syncToWeb().catch((e) => console.warn('[SYNC] Failed syncToWeb (non-blocking):', e));

    return NextResponse.json({ ...order, trackBase: trackBaseUrl() });
  } catch (error) {
    console.error('Error updating order:', error);
    return NextResponse.json({ error: 'Uložení zakázky selhalo (chyba serveru)' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({
      where: { id },
      select: { stav: true, zakaznik_id: true, ebay_stav: true, ebayItemId: true, aukro_vystaveno: true, aukro_stazeno_kdy: true, dily: true },
    });
    if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
    // Smazáním by zmizela jediná stopa po živém inzerátu (hrozí prodej hodinek, které Hub nezná).
    if (order.ebay_stav === 'PUBLISHED' || order.ebay_stav === 'PUBLISHING' || order.ebayItemId) {
      return NextResponse.json({ error: 'Zakázka má inzerát na eBay. Nejdřív ho stáhněte, potom ji půjde smazat.' }, { status: 409 });
    }
    if (order.aukro_vystaveno && !order.aukro_stazeno_kdy) {
      return NextResponse.json({ error: 'Zakázka má inzerát na Aukru. Nejdřív ho stáhněte a potvrďte, potom ji půjde smazat.' }, { status: 409 });
    }

    await prisma.$transaction(async (tx) => {
      // U rozpracované zakázky se vydané díly vrátí na sklad; u hotové jsou už v hodinkách.
      const state = normalizeOrderState(order.stav);
      const finished = state === 'Na prodej' || CLOSED_STATES.some(s => s === state);
      if (!finished) {
        for (const d of order.dily) {
          await tx.dil.update({ where: { id: d.dil_id }, data: { skladem: { increment: d.mnozstvi } } });
        }
      }
      await tx.zakazkaDil.deleteMany({ where: { zakazka_id: id } });
      await tx.fotka.deleteMany({ where: { zakazka_id: id } });
      await tx.orderEvent.deleteMany({ where: { zakazka_id: id } });
      await tx.marketingAsset.deleteMany({ where: { zakazka_id: id } });
      // Flip z Watch Radaru: inzerát zůstává v radaru, jen bez vazby (jinak by zůstal skrytý jako „koupený").
      await tx.radarNabidka.updateMany({ where: { zakazka_id: id }, data: { zakazka_id: null } });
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

    syncToWeb().catch((e) => console.warn('[SYNC] Failed syncToWeb after delete:', e));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting order:', error);
    return NextResponse.json({ error: 'Smazání zakázky selhalo' }, { status: 500 });
  }
}
