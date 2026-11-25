import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { TimegrapherSchema } from '@/lib/zodSchemas';
import { normalizeOrderState } from '@/lib/orderStates';
import { autoAdvance } from '@/lib/autoAdvance';

const safeParse = (raw: string | null) => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

/** Polohy tak, jak je ukládá formulář zakázky v Hubu (DU, DD, CL, CR, CU, CD). */
// Polohy formuláře zakázky v Hubu: DU, DD, CL, CR, CU, CD.
// Starší / alternativní názvy → stejná poloha (ať se jedna poloha neuloží dvakrát pod jiným klíčem).
const ALIASES: Record<string, string> = { CH: 'DU', CB: 'DD', H9: 'CL', H3: 'CR', H12: 'CU', H6: 'CD' };

/**
 * Zakázky pro výběr ve vibrografu (AurivonTG): všechny kromě prodaných, nejdřív ty na ponku.
 * Vrací i už uložené měření, ať AurivonTG ukáže, co je v zakázce zapsané.
 */
export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      where: { stav: { notIn: ['Prodano', 'Prodáno'] } },
      include: { zakaznik: true },
      orderBy: { id: 'desc' },
    });
    const done = (s: string) => ['Hotovo', 'Na prodej'].includes(normalizeOrderState(s) ?? '');
    return NextResponse.json(orders
      .sort((a, b) => Number(done(a.stav)) - Number(done(b.stav)) || b.id - a.id)
      .map(o => ({
        id: o.id,
        znacka: o.znacka,
        model: o.model || '',
        kalibr: o.kalibr || '',
        stav: o.stav,
        zakaznik_jmeno: o.zakaznik?.jmeno || 'Neznámý',
        timegrapher_in: safeParse(o.timegrapher_in),
        timegrapher_out: safeParse(o.timegrapher_out),
      })));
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

    const existing = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true, timegrapher_in: true, timegrapher_out: true } });
    if (!existing) return NextResponse.json({ error: `Zakázka #${orderId} neexistuje` }, { status: 404 });

    const canon = (k: string) => ALIASES[k.toUpperCase()] ?? k.toUpperCase();
    const incoming: Record<string, { d: string; a: string; b: string }> = {};
    for (const [k, v] of Object.entries(parsed.data)) {
      if (!v) continue;
      incoming[canon(k)] = { d: String(v.d ?? ''), a: String(v.a ?? ''), b: String(v.b ?? '') };
    }

    let result = incoming;
    if (body.merge === true) {
      const prev = safeParse(stage === 'out' ? existing.timegrapher_out : existing.timegrapher_in) ?? {};
      const base: Record<string, { d: string; a: string; b: string }> = {};
      for (const [k, v] of Object.entries(prev as Record<string, { d?: unknown; a?: unknown; b?: unknown }>)) {
        if (!v || typeof v !== 'object') continue;
        const key = canon(k);
        const entry = { d: String(v.d ?? ''), a: String(v.a ?? ''), b: String(v.b ?? '') };
        // starý alias nepřepíše vyplněný kanonický klíč
        if (!base[key] || (!base[key].d && !base[key].a && !base[key].b)) base[key] = entry;
      }
      result = { ...base, ...incoming };
    }

    const serialized = JSON.stringify(result);
    const order = await prisma.zakazka.update({
      where: { id: orderId },
      data: stage === 'out' ? { timegrapher_out: serialized } : { timegrapher_in: serialized },
      select: { id: true, timegrapher_in: true, timegrapher_out: true },
    });

    // Měření posune zakázku samo: vstupní měření → Diagnostika, měření po servisu → Seřizování.
    // Jen dopředu a jen z dřívějších fází (lib/autoAdvance) — ruční stav se nepřepisuje.
    const stav = stage === 'out'
      ? await autoAdvance(orderId, 'Seřizování', ['Přijato', 'Diagnostika', 'Opravuje se'], 'TG_VYSTUP')
      : await autoAdvance(orderId, 'Diagnostika', ['Přijato'], 'TG_VSTUP');

    return NextResponse.json({ success: true, stage, order, ...(stav ? { stav } : {}) });
  } catch (error) {
    console.error('Error syncing timegrapher data:', error);
    return NextResponse.json({ error: 'Uložení měření selhalo' }, { status: 500 });
  }
}
