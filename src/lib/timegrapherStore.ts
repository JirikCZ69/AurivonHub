/**
 * Měření z timegrapheru v zakázce — jediné místo, které je zapisuje a čte pro výběr zakázky.
 * Používá ho AurivonTG (PUT /api/agent/timegrapher) i Timegrapher v Hubu (/api/tg/*).
 *
 * Polohy se ukládají pod klíči formuláře Hubu (DU, DD, CL, CR, CU, CD); staré aliasy se převedou.
 */
import prisma from '@/lib/prisma';
import { normalizeOrderState } from '@/lib/orderStates';
import { autoAdvance } from '@/lib/autoAdvance';
import { canonicalizeTgPositions, mergeTgPositions, type TgEntry } from '@/lib/tgRecord';
import type { OrderStatus } from '@/types/domain';

export { canonTgPosition, canonicalizeTgPositions, mergeTgPositions, TG_ALIASES } from '@/lib/tgRecord';

export type TgStage = 'in' | 'out';

const safeParse = (raw: string | null) => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

export type TimegrapherOrder = {
  id: number;
  znacka: string;
  model: string;
  kalibr: string;
  stav: string;
  zakaznik_jmeno: string;
  timegrapher_in: unknown;
  timegrapher_out: unknown;
};

/** Zakázky pro výběr ve vibrografu: všechny kromě prodaných, nejdřív ty na ponku. I s už uloženým měřením. */
export async function listTimegrapherOrders(): Promise<TimegrapherOrder[]> {
  const orders = await prisma.zakazka.findMany({
    where: { stav: { notIn: ['Prodano', 'Prodáno'] } },
    include: { zakaznik: true },
    orderBy: { id: 'desc' },
  });
  const done = (s: string) => ['Hotovo', 'Na prodej'].includes(normalizeOrderState(s) ?? '');
  return orders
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
    }));
}

export type SaveResult = {
  order: { id: number; timegrapher_in: string | null; timegrapher_out: string | null };
  stav: OrderStatus | null;
};

/**
 * Zapíše měření jedné fáze. `positions` musí být už ověřené (TimegrapherSchema).
 *  - merge: true → zapíše jen poslané polohy a ostatní v zakázce nechá,
 *  - bez merge → nahradí celé měření dané fáze.
 * Pak posune stav zakázky (jen dopředu): vstupní měření → Diagnostika, po servisu → Seřizování.
 * Vrací null, když zakázka neexistuje.
 */
export async function saveTimegrapher(
  orderId: number,
  stage: TgStage,
  positions: Record<string, { d?: unknown; a?: unknown; b?: unknown } | null | undefined>,
  { merge }: { merge: boolean },
): Promise<SaveResult | null> {
  const existing = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true, timegrapher_in: true, timegrapher_out: true } });
  if (!existing) return null;

  const incoming = canonicalizeTgPositions(positions);
  const result: Record<string, TgEntry> = merge
    ? mergeTgPositions(stage === 'out' ? existing.timegrapher_out : existing.timegrapher_in, incoming)
    : incoming;

  const serialized = JSON.stringify(result);
  const order = await prisma.zakazka.update({
    where: { id: orderId },
    data: stage === 'out' ? { timegrapher_out: serialized } : { timegrapher_in: serialized },
    select: { id: true, timegrapher_in: true, timegrapher_out: true },
  });

  // Jen dopředu a jen z dřívějších fází (lib/autoAdvance) — ruční stav se nepřepisuje.
  const stav = stage === 'out'
    ? await autoAdvance(orderId, 'Seřizování', ['Přijato', 'Diagnostika', 'Opravuje se'], 'TG_VYSTUP')
    : await autoAdvance(orderId, 'Diagnostika', ['Přijato'], 'TG_VSTUP');

  return { order, stav };
}
