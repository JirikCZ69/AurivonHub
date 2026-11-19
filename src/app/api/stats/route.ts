import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { CLOSED_STATES, normalizeOrderState } from '@/lib/orderStates';

/**
 * KPI dashboardu. Pravidla jsou stejná jako v detailu zakázky (záložka Finance):
 * - tržba zakázky = cena pro klienta / prodejní cena (cena_odhad), jinak cena práce,
 * - náklady = nákupní cena (flip) + díly v nákupní ceně započtené při vydání + ostatní náklady.
 * Tržba se počítá jen u uzavřených zakázek (Hotovo, Prodáno) — rozpracovaný odhad není peníz.
 */
const WINDOW_DAYS = 30;

export async function GET() {
  try {
    const [allOrders, allParts] = await Promise.all([
      prisma.zakazka.findMany({ include: { dily: true } }),
      prisma.dil.findMany({ orderBy: { nazev: 'asc' } }),
    ]);

    const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
    let revenue = 0;
    let expenses = 0;
    let activeOrders = 0;
    let closedInWindow = 0;
    const byState = new Map<string, number>();

    for (const order of allOrders) {
      const state = normalizeOrderState(order.stav) ?? order.stav;
      byState.set(state, (byState.get(state) ?? 0) + 1);

      if (!CLOSED_STATES.includes(state as (typeof CLOSED_STATES)[number])) {
        activeOrders++;
        continue;
      }

      const closedAt = (state === 'Prodano' ? order.prodano_kdy : null) ?? order.dokonceno_kdy ?? order.prijato_kdy;
      if (closedAt < since) continue;

      const partsCost = order.dily.reduce((acc, d) => acc + (d.cena_kus_zapoctena ?? 0) * d.mnozstvi, 0);
      // Prodané kusy: skutečná cena prodeje (− poplatky, € přes kurz ČNB), jinak cena z formuláře jako dřív.
      const rate = order.prodano_mena === 'EUR' ? order.prodano_kurz : 1;
      const sale = state === 'Prodano' && order.prodano_za != null && rate ? (order.prodano_za - (order.poplatky ?? 0)) * rate : null;
      revenue += sale ?? order.cena_odhad ?? order.cena_prace ?? 0;
      expenses += partsCost + (order.naklady_ostatni ?? 0) + (order.nakupni_cena ?? 0);
      closedInWindow++;
    }

    const lowStockParts = allParts.filter((p) => p.skladem <= p.min_limit);
    const ordersMissingParts = allOrders
      .filter((o) => o.chybejici_dily?.trim() && !CLOSED_STATES.includes((normalizeOrderState(o.stav) ?? '') as (typeof CLOSED_STATES)[number]))
      .map(o => ({ ...o, dily: undefined }));
    const inventoryValue = allParts.reduce((acc, p) => acc + p.skladem * (p.nakupni_cena || 0), 0);

    return NextResponse.json({
      windowDays: WINDOW_DAYS,
      activeOrders,
      closedOrders: closedInWindow,
      revenue,
      expenses,
      monthlyProfit: revenue - expenses,
      inventoryValue,
      lowStockParts,
      ordersMissingParts,
      ordersByStav: [...byState].map(([stav, count]) => ({ stav, count })),
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst statistiky' }, { status: 500 });
  }
}
