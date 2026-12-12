/**
 * Watch Radar → Profit AI: „Koupil jsem" založí Flip zakázku s nákupní cenou a vazbou na inzerát.
 * Zakázka pak jde do marží Profit AI jako každý jiný flip a po prodeji radar porovná svůj odhad se skutečností.
 *
 * Odhad se porovnává ten z OKAMŽIKU NÁKUPU (uložený v události RADAR_NAKUP): ocenění v radaru se dál přepočítává,
 * dokud inzerát visí, a pozdější číslo by přesnost radaru zkreslilo.
 */
import prisma from '@/lib/prisma';
import { INTERNAL_CUSTOMER, schedulePolish } from '@/lib/customerTexts';
import { isSoldState } from '@/lib/orderStates';
import { isCandidateStav } from '@/lib/radar/normalize';

export class RadarBuyError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const brandName = (b: string) => (b === 'glashutte' ? 'Glashütte' : b.charAt(0).toUpperCase() + b.slice(1));
const titleCase = (s: string) => s.replace(/(^|\s)(\p{L})/gu, (_, sp: string, c: string) => sp + c.toUpperCase());

/** Odkaz na inzerát jen jako http(s) — data jsou ze zdroje, do href se nic jiného nedostane. */
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : null);

/** Značka / model / kalibr pro zakázku z rozpoznaného modelu; bez řady zůstane název inzerátu, ať jde kus poznat. */
export function orderFields(n: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; znacka_zdroj: string | null; nazev: string }) {
  const znacka = n.model_znacka ? brandName(n.model_znacka) : n.znacka_zdroj?.trim() || 'Neznámá';
  const model = n.model_rada ? titleCase(n.model_rada) : n.nazev.trim().slice(0, 80);
  const kalibr = n.model_kalibr ? (n.model_znacka === 'seiko' ? n.model_kalibr.toUpperCase() : n.model_kalibr) : null;
  return { znacka, model, kalibr };
}

/** Odhad radaru v okamžiku nákupu (payload události RADAR_NAKUP). */
export type BuySnapshot = {
  prodejNizky: number | null; prodejStred: number | null; prodejVysoky: number | null;
  nakup: number | null; ziskNizky: number | null; verdikt: string | null; jistota: number | null;
};

const numOrNull = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Přečte odhad z payloadu události; poškozený / starý payload → null (použije se aktuální odhad v radaru). */
export function readSnapshot(payload: string | null | undefined): BuySnapshot | null {
  if (!payload) return null;
  try {
    const o = (JSON.parse(payload) as { odhad?: Record<string, unknown> })?.odhad;
    if (!o || typeof o !== 'object') return null;
    return {
      prodejNizky: numOrNull(o.prodejNizky), prodejStred: numOrNull(o.prodejStred), prodejVysoky: numOrNull(o.prodejVysoky),
      nakup: numOrNull(o.nakup), ziskNizky: numOrNull(o.ziskNizky),
      verdikt: typeof o.verdikt === 'string' ? o.verdikt : null, jistota: numOrNull(o.jistota),
    };
  } catch { return null; }
}

/** Založí Flip zakázku (jednou — opakované kliknutí vrátí tu existující). */
export async function radarBought(id: number, cenaCzk: number) {
  const n = await prisma.radarNabidka.findUnique({
    where: { id },
    select: {
      id: true, zdroj: true, externi_id: true, url: true, nazev: true, stav_kod: true, znacka_zdroj: true,
      model_znacka: true, model_rada: true, model_kalibr: true,
      odhad_prodej_nizky: true, odhad_prodej_stred: true, odhad_prodej_vysoky: true, odhad_nakup_czk: true, zisk_nizky: true, verdikt: true, jistota: true,
    },
  });
  if (!n) throw new RadarBuyError('Nabídka v radaru není', 404);
  if (!isCandidateStav(n.stav_kod)) throw new RadarBuyError('Zakázku jde založit jen z kandidáta (nefunkční kus nebo stav neuveden)', 409);

  const snapshot: BuySnapshot = {
    prodejNizky: n.odhad_prodej_nizky, prodejStred: n.odhad_prodej_stred, prodejVysoky: n.odhad_prodej_vysoky,
    nakup: n.odhad_nakup_czk, ziskNizky: n.zisk_nizky, verdikt: n.verdikt, jistota: n.jistota,
  };

  const res = await prisma.$transaction(async tx => {
    // Uvnitř transakce znovu: dvojklik nebo dvě okna nesmí založit dvě zakázky.
    const cur = await tx.radarNabidka.findUnique({ where: { id }, select: { zakazka_id: true } });
    if (cur?.zakazka_id && await tx.zakazka.findUnique({ where: { id: cur.zakazka_id }, select: { id: true } })) {
      return { zakazkaId: cur.zakazka_id, nova: false };
    }
    const internal = await tx.zakaznik.findFirst({ where: { jmeno: INTERNAL_CUSTOMER }, orderBy: { id: 'asc' } })
      ?? await tx.zakaznik.create({ data: { jmeno: INTERNAL_CUSTOMER } });
    const z = await tx.zakazka.create({
      data: { zakaznik_id: internal.id, typ_zakazky: 'Flip', stav: 'Přijato', ...orderFields(n), nakupni_cena: cenaCzk, trackingToken: null },
      select: { id: true },
    });
    await tx.orderEvent.create({
      data: {
        zakazka_id: z.id, typ: 'RADAR_NAKUP',
        payload: JSON.stringify({ nabidka: n.id, zdroj: n.zdroj, externi_id: n.externi_id, url: n.url, nazev: n.nazev, cena: cenaCzk, odhad: snapshot }),
      },
    });
    await tx.radarNabidka.update({ where: { id }, data: { zakazka_id: z.id } });
    return { zakazkaId: z.id, nova: true };
  });
  if (res.nova) schedulePolish(res.zakazkaId);
  return res;
}

/** Odhady z okamžiku nákupu podle zakázky (poslední událost RADAR_NAKUP). */
async function snapshotsFor(zakazkaIds: number[]) {
  if (!zakazkaIds.length) return new Map<number, BuySnapshot>();
  const ev = await prisma.orderEvent.findMany({
    where: { typ: 'RADAR_NAKUP', zakazka_id: { in: zakazkaIds } },
    orderBy: { id: 'asc' },
    select: { zakazka_id: true, payload: true },
  });
  const out = new Map<number, BuySnapshot>();
  for (const e of ev) { const s = readSnapshot(e.payload); if (s) out.set(e.zakazka_id, s); }
  return out;
}

/** Inzerát, ze kterého zakázka vznikla (pro detail zakázky), s odhadem z okamžiku nákupu. */
export async function radarSourceOf(zakazkaId: number) {
  const n = await prisma.radarNabidka.findFirst({
    where: { zakazka_id: zakazkaId },
    select: { id: true, zdroj: true, url: true, nazev: true, odhad_prodej_nizky: true, odhad_prodej_stred: true, odhad_prodej_vysoky: true, zisk_nizky: true },
  });
  if (!n) return null;
  const s = (await snapshotsFor([zakazkaId])).get(zakazkaId);
  return {
    id: n.id, zdroj: n.zdroj, url: safeUrl(n.url), nazev: n.nazev,
    odhad_prodej_nizky: s ? s.prodejNizky : n.odhad_prodej_nizky,
    odhad_prodej_stred: s ? s.prodejStred : n.odhad_prodej_stred,
    odhad_prodej_vysoky: s ? s.prodejVysoky : n.odhad_prodej_vysoky,
    zisk_nizky: s ? s.ziskNizky : n.zisk_nizky,
  };
}

type SoldOrder = { stav: string; prodano_za: number | null; prodano_mena: string | null; prodano_kurz: number | null };

/** Skutečná prodejní cena v Kč; EUR jen s kurzem (nic se nedopočítává). null = neprodáno / neúplné. */
export function saleCzk(o: SoldOrder): number | null {
  if (!isSoldState(o.stav) || !o.prodano_za || o.prodano_za <= 0) return null;
  if (o.prodano_mena === 'EUR') return o.prodano_kurz ? o.prodano_za * o.prodano_kurz : null;
  return o.prodano_za;
}

/** Medián absolutní chyby odhadu (v %) proti skutečné prodejní ceně — čistá funkce. */
export function purchaseAccuracy(pairs: { odhad: number | null; prodej: number | null }[]) {
  const errs = pairs
    .filter((p): p is { odhad: number; prodej: number } => p.odhad != null && p.odhad > 0 && p.prodej != null && p.prodej > 0)
    .map(p => (Math.abs(p.odhad - p.prodej) / p.prodej) * 100)
    .sort((a, b) => a - b);
  if (!errs.length) return { prodano: 0, medianChybaPct: null as number | null };
  const m = errs.length / 2;
  return { prodano: errs.length, medianChybaPct: Math.round(errs.length % 2 ? errs[Math.floor(m)] : (errs[m - 1] + errs[m]) / 2) };
}

/**
 * Odhad vs. skutečnost u kusů koupených přes radar: prodejní cena po opravě (odhad = střed v okamžiku nákupu)
 * proti skutečné prodejní ceně. Počítá se jen prodaný kus s cenou (EUR jen s kurzem ČNB) — nic se nedopočítává.
 */
export async function radarPurchaseAccuracy() {
  const rows = await prisma.radarNabidka.findMany({ where: { zakazka_id: { not: null } }, select: { zakazka_id: true, odhad_prodej_stred: true } });
  if (!rows.length) return { koupeno: 0, prodano: 0, medianChybaPct: null as number | null };
  const ids = rows.map(r => r.zakazka_id!);
  const [orders, snaps] = await Promise.all([
    prisma.zakazka.findMany({ where: { id: { in: ids } }, select: { id: true, stav: true, prodano_za: true, prodano_mena: true, prodano_kurz: true } }),
    snapshotsFor(ids),
  ]);
  const byId = new Map(orders.map(o => [o.id, o]));
  const pairs = rows.flatMap(r => {
    const o = byId.get(r.zakazka_id!);
    if (!o) return [];
    const s = snaps.get(r.zakazka_id!);
    return [{ odhad: s ? s.prodejStred : r.odhad_prodej_stred, prodej: saleCzk(o) }];
  });
  return { koupeno: pairs.length, ...purchaseAccuracy(pairs) };
}
