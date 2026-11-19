import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { ORDER_STATE_LABEL, normalizeOrderState } from '@/lib/orderStates';

export const dynamic = 'force-dynamic';

/** Bez diakritiky a velikosti písmen („prim" najde „PRIM", „serizovani" najde „Seřizování"). */
const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** GET ?q= — hledání v zakázkách, zákaznících a dílech (lokálně, okamžitě, zdarma). */
export async function GET(request: Request) {
  const q = fold(new URL(request.url).searchParams.get('q')).trim();
  if (q.length < 2) return NextResponse.json({ orders: [], customers: [], parts: [] });
  const terms = q.split(/\s+/).filter(Boolean);
  const hit = (...fields: unknown[]) => { const hay = fold(fields.join(' ')); return terms.every(t => hay.includes(t)); };

  const [orders, customers, parts] = await Promise.all([
    prisma.zakazka.findMany({ include: { zakaznik: { select: { jmeno: true } } }, orderBy: { id: 'desc' } }),
    prisma.zakaznik.findMany({ include: { _count: { select: { zakazky: true } } } }),
    prisma.dil.findMany(),
  ]);
  return NextResponse.json({
    orders: orders.filter(o => hit(`#${o.id}`, o.id, o.znacka, o.model, o.kalibr, o.serial_number, o.material_pouzdra, o.zakaznik?.jmeno, o.diagnostika, o.stav))
      .slice(0, 12).map(o => {
        const st = normalizeOrderState(o.stav);
        return {
          id: o.id, title: [o.znacka, o.model].filter(Boolean).join(' '), stav: st ? ORDER_STATE_LABEL[st] : o.stav,
          typ: o.typ_zakazky, kalibr: o.kalibr, serial: o.serial_number, zakaznik: o.zakaznik?.jmeno ?? null,
          // U prodaných jen potvrzená cena prodeje (inzerovaná cena není prodejní).
          cena: st === 'Prodano' ? o.prodano_za : o.cena_odhad ?? null, prodano: st === 'Prodano', prodano_mena: st === 'Prodano' ? o.prodano_mena : null,
        };
      }),
    customers: customers.filter(c => hit(c.jmeno, c.email, c.telefon, c.ig_handle)).slice(0, 8)
      .map(c => ({ id: c.id, jmeno: c.jmeno, kontakt: c.telefon || c.email || c.ig_handle || null, zakazek: c._count.zakazky })),
    parts: parts.filter(p => hit(p.nazev, p.kategorie, p.kompatibilita, p.lokace)).slice(0, 8)
      .map(p => ({ id: p.id, nazev: p.nazev, skladem: p.skladem, lokace: p.lokace, kompatibilita: p.kompatibilita })),
  });
}
