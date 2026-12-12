import { NextResponse } from 'next/server';
import { TimegrapherSchema } from '@/lib/zodSchemas';
import { listTimegrapherOrders, saveTimegrapher } from '@/lib/timegrapherStore';

// Polohy formuláře zakázky v Hubu: DU, DD, CL, CR, CU, CD (aliasy a sloučení: lib/timegrapherStore).

/**
 * Zakázky pro výběr ve vibrografu (AurivonTG): všechny kromě prodaných, nejdřív ty na ponku.
 * Vrací i už uložené měření, ať AurivonTG ukáže, co je v zakázce zapsané.
 */
export async function GET() {
  try {
    return NextResponse.json(await listTimegrapherOrders());
  } catch (error) {
    console.error('Error fetching timegrapher orders:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst zakázky' }, { status: 500 });
  }
}

/**
 * Zápis měření z vibrografu (PRD §4.2 „PUT /api/agent/timegrapher").
 * Body: { orderId, stage?: 'in'|'out', timegrapher_in | timegrapher_out | timegrapher, merge? }
 *  - merge: true → zapíše jen poslané polohy a ostatní v zakázce nechá (AurivonTG ukládá po jedné poloze),
 *  - bez merge → nahradí celé měření dané fáze (původní chování).
 * Polohy se ukládají pod klíči formuláře Hubu (DU, DD, CL, CR, CU, CD).
 */
export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

    const orderId = Number(body.orderId ?? body.id);
    if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) {
      return NextResponse.json({ error: 'Chybí nebo je neplatné orderId' }, { status: 400 });
    }

    const stage = body.stage === 'out' || (body.stage === undefined && body.timegrapher_out) ? 'out' : 'in';
    const raw = stage === 'out'
      ? body.timegrapher_out ?? body.timegrapher ?? body.timegrapher_in
      : body.timegrapher_in ?? body.timegrapher ?? body.timegrapher_out;
    if (!raw) return NextResponse.json({ error: 'Chybí data měření' }, { status: 400 });

    let value: unknown = raw;
    if (typeof raw === 'string') {
      try { value = JSON.parse(raw); } catch { return NextResponse.json({ error: 'Měření není platný JSON' }, { status: 400 }); }
    }
    const parsed = TimegrapherSchema.safeParse(value);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Neplatný formát měření (očekává se {POZICE: {d, a, b}})' }, { status: 400 });
    }

    const saved = await saveTimegrapher(orderId, stage, parsed.data, { merge: body.merge === true });
    if (!saved) return NextResponse.json({ error: `Zakázka #${orderId} neexistuje` }, { status: 404 });
    const { order, stav } = saved;

    return NextResponse.json({ success: true, stage, order, ...(stav ? { stav } : {}) });
  } catch (error) {
    console.error('Error syncing timegrapher data:', error);
    return NextResponse.json({ error: 'Uložení měření selhalo' }, { status: 500 });
  }
}
