/**
 * Profit AI → Trh: sledované modely, jejich ceny na eBay.de a kolik na nich může zbýt.
 *
 * Zdroje (nic se nevymýšlí):
 *  - prodejní strana = medián INZEROVANÝCH pevných cen na eBay.de (marketPrices.ts), ne skutečně prodané kusy,
 *  - nákupní strana = vaše vlastní nákupní ceny u zakázek téhož modelu; když chybí, nejlevnější čtvrtina eBay,
 *  - náklady = vaše předpoklady (servis, poplatky, cílový zisk) — editovatelné na stránce, uložené v Nastavení.
 * Obnova: jednou za ~20 h na pozadí (scheduler), ~1 volání eBay na model a den (limit je 5000/den).
 */
import prisma from '@/lib/prisma';
import { getSetting, setSetting } from '@/lib/settings';
import { askingPrices, latestSnapshot, normQuery, priceHistory, titleMatches, usableListing, type PriceSample } from '@/lib/marketPrices';
import { normalizeOrderState } from '@/lib/orderStates';

const LIST_KEY = 'trh_sledovane';
const ASSUME_KEY = 'trh_predpoklady';
const STALE_MS = 20 * 3600_000;
const MAX_WATCH = 20;
export const WATCH_SUGGESTIONS = ['poljot', 'raketa', 'wostok', 'slava', 'seiko 5', 'gub glashütte', 'prim spartak', 'zenith'];

export type Assumptions = { servis: number; poplatkyPct: number; cilZisk: number };
const DEFAULT_ASSUME: Assumptions = { servis: 800, poplatkyPct: 12, cilZisk: 1000 };

export type WatchDeal = { title: string; url: string; totalCzk: number; priceEur: number; shipEur: number | null; auction: boolean; image: string | null };
export type WatchRow = {
  dotaz: string;
  updatedAt: string | null;
  listings: number; total: number;
  medianCzk: number | null; p25Czk: number | null; p75Czk: number | null; minCzk: number | null; maxCzk: number | null;
  trendPct: number | null; trendDays: number | null;
  netSellCzk: number | null;      // medián po poplatcích
  maxBuyCzk: number | null;       // nejvyšší rozumná nákupní cena
  buyRefCzk: number | null; buyRefSource: 'vlastní nákupy' | 'levná čtvrtina eBay' | 'nejlevnější na eBay' | null;
  roomCzk: number | null;         // co zbude po nákupu, servisu a poplatcích
  verdict: 'vyplatí se' | 'na hraně' | 'nevyplatí se' | 'málo dat' | 'čeká na data';
  deals: WatchDeal[];
  own: { bought: number; avgBuyCzk: number | null; sold: number; avgMarginCzk: number | null; forSale: { id: number; askCzk: number | null }[] };
};

const g = globalThis as unknown as { __aurivonWatch?: { busy: boolean; last?: string } };

// ── Seznam a předpoklady ───────────────────────────────────────────────

/** Výchozí seznam = modely z vašich vlastních zakázek (co opravdu opravujete a prodáváte). */
async function defaultList(): Promise<string[]> {
  const orders = await prisma.zakazka.findMany({ select: { znacka: true, model: true }, orderBy: { id: 'asc' } });
  const out: string[] = [];
  for (const o of orders) {
    const brand = (o.znacka || '').trim(); const model = (o.model || '').trim();
    const q = normQuery(model && model.toLowerCase().includes(brand.toLowerCase()) ? model : `${brand} ${model}`);
    if (q.length >= 3 && !out.includes(q)) out.push(q);
  }
  return out.slice(0, MAX_WATCH);
}

export async function getWatchlist(): Promise<string[]> {
  const raw = await getSetting(LIST_KEY, '');
  if (raw) { try { const l = JSON.parse(raw); if (Array.isArray(l)) return l.filter((x): x is string => typeof x === 'string'); } catch { /* znovu níže */ } }
  const list = await defaultList();
  await setSetting(LIST_KEY, JSON.stringify(list));
  return list;
}

export async function addWatch(q: string) {
  const query = normQuery(q);
  if (query.length < 2) throw new Error('Zadejte aspoň 2 znaky.');
  const list = await getWatchlist();
  if (!list.includes(query)) {
    if (list.length >= MAX_WATCH) throw new Error(`Sledovat jde nejvýš ${MAX_WATCH} modelů — nejdřív nějaký odeberte.`);
    list.push(query);
    await setSetting(LIST_KEY, JSON.stringify(list));
  }
  return query;
}

export async function removeWatch(q: string) {
  const query = normQuery(q);
  await setSetting(LIST_KEY, JSON.stringify((await getWatchlist()).filter(x => x !== query)));
}

export async function getAssumptions(): Promise<Assumptions> {
  try { return { ...DEFAULT_ASSUME, ...JSON.parse(await getSetting(ASSUME_KEY, '{}')) }; } catch { return DEFAULT_ASSUME; }
}

export async function setAssumptions(a: Partial<Assumptions>) {
  const cur = await getAssumptions();
  const clean = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : undefined);
  const next: Assumptions = {
    servis: clean(a.servis, 1_000_000) ?? cur.servis,
    poplatkyPct: clean(a.poplatkyPct, 60) ?? cur.poplatkyPct,
    cilZisk: clean(a.cilZisk, 1_000_000) ?? cur.cilZisk,
  };
  await setSetting(ASSUME_KEY, JSON.stringify(next));
  return next;
}

// ── Obnova z eBay ──────────────────────────────────────────────────────

/** Obnoví modely, jejichž data jsou starší než ~20 h (nebo všechny s `force`). Běží jen jednou naráz. */
export async function refreshWatch(opts: { force?: boolean; only?: string } = {}) {
  const state = (g.__aurivonWatch ??= { busy: false });
  if (state.busy) return { refreshed: 0, errors: [] as string[], busy: true };
  state.busy = true;
  const errors: string[] = [];
  let refreshed = 0;
  try {
    const list = opts.only ? [normQuery(opts.only)] : await getWatchlist();
    for (const q of list) {
      const last = await latestSnapshot(q);
      if (!opts.force && !opts.only && last && Date.now() - new Date(last.vytvoreno).getTime() < STALE_MS) continue;
      try { await askingPrices(q, true); refreshed++; }
      catch (e) { errors.push(`${q}: ${e instanceof Error ? e.message : 'chyba'}`); if (/token|oauth|401|EBAY_APP_ID/i.test(String(e))) break; }
      await new Promise(r => setTimeout(r, 700));
    }
    state.last = new Date().toISOString();
  } finally {
    state.busy = false;
  }
  return { refreshed, errors, busy: false };
}

export const watchBusy = () => !!g.__aurivonWatch?.busy;

// ── Tabulka ───────────────────────────────────────────────────────────

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function watchBoard() {
  const [list, assume, orders] = await Promise.all([
    getWatchlist(), getAssumptions(),
    prisma.zakazka.findMany({ where: { typ_zakazky: 'Flip' }, include: { dily: true } }),
  ]);

  const rows: WatchRow[] = [];
  for (const dotaz of list) {
    const s = await latestSnapshot(dotaz);
    const k = s?.kurz_czk ?? null;
    const czk = (eur: number | null | undefined) => (eur != null && k ? eur * k : null);

    // Vlastní zakázky stejného modelu (všechna slova dotazu ve značce + modelu).
    const mine = orders.filter(o => titleMatches(`${o.znacka} ${o.model ?? ''}`, dotaz));
    const buys = mine.map(o => o.nakupni_cena).filter((x): x is number => x != null && x > 0);
    const soldDone = mine.filter(o => normalizeOrderState(o.stav) === 'Prodano' && o.prodano_za != null && o.nakupni_cena != null
      && (o.prodano_mena !== 'EUR' || !!o.prodano_kurz));
    const margins = soldDone.map(o => {
      const rev = (o.prodano_za! - (o.poplatky ?? 0)) * (o.prodano_mena === 'EUR' ? o.prodano_kurz! : 1);
      const cost = (o.nakupni_cena ?? 0) + (o.naklady_ostatni ?? 0) + o.dily.reduce((a, d) => a + (d.cena_kus_zapoctena ?? 0) * d.mnozstvi, 0);
      return rev - cost;
    });
    const own = {
      bought: buys.length, avgBuyCzk: avg(buys), sold: soldDone.length, avgMarginCzk: avg(margins),
      forSale: mine.filter(o => normalizeOrderState(o.stav) === 'Na prodej').map(o => ({ id: o.id, askCzk: o.cena_odhad ?? null })),
    };

    const medianCzk = czk(s?.median_eur);
    const netSellCzk = medianCzk != null ? medianCzk * (1 - assume.poplatkyPct / 100) : null;
    const maxBuyCzk = netSellCzk != null ? netSellCzk - assume.servis - assume.cilZisk : null;

    // Nákupní reference: vaše skutečné nákupy > levná čtvrtina eBay > nejlevnější kus.
    let buyRefCzk: number | null = null; let buyRefSource: WatchRow['buyRefSource'] = null;
    if (own.avgBuyCzk != null) { buyRefCzk = own.avgBuyCzk; buyRefSource = 'vlastní nákupy'; }
    else if (s?.p25_eur != null) { buyRefCzk = czk(s.p25_eur); buyRefSource = 'levná čtvrtina eBay'; }
    else if (s?.min_eur != null && s.pocet >= 5) { buyRefCzk = czk(s.min_eur); buyRefSource = 'nejlevnější na eBay'; }
    const roomCzk = netSellCzk != null && buyRefCzk != null ? netSellCzk - assume.servis - buyRefCzk : null;

    // Trend: proti snímku starému aspoň 6 dní.
    let trendPct: number | null = null; let trendDays: number | null = null;
    if (s?.median_eur != null) {
      const hist = await priceHistory(dotaz);
      const cutoff = new Date(s.vytvoreno).getTime() - 6 * 86400_000;
      const old = [...hist].reverse().find(h => new Date(h.at).getTime() <= cutoff);
      if (old) { trendPct = ((s.median_eur - old.median_eur) / old.median_eur) * 100; trendDays = Math.round((new Date(s.vytvoreno).getTime() - new Date(old.at).getTime()) / 86400_000); }
    }

    // Nákupní příležitosti na eBay: kusy, které se i s poštovným vejdou pod max. nákupní cenu.
    const deals: WatchDeal[] = maxBuyCzk != null && maxBuyCzk > 0 && k
      ? (s?.vzorky ?? []).filter((v: PriceSample) => v.currency === 'EUR' && usableListing(v.title, dotaz))
        .map(v => ({ title: v.title, url: v.url, priceEur: v.price, shipEur: v.ship ?? null, auction: !!v.auction, image: v.image ?? null, totalCzk: (v.price + (v.ship ?? 0)) * k }))
        .filter(d => d.totalCzk <= maxBuyCzk).sort((a, b) => a.totalCzk - b.totalCzk).slice(0, 3)
      : [];

    let verdict: WatchRow['verdict'];
    if (!s) verdict = 'čeká na data';
    else if (s.pocet < 5 || roomCzk == null) verdict = 'málo dat';
    else if (roomCzk >= assume.cilZisk) verdict = 'vyplatí se';
    else if (roomCzk >= 0) verdict = 'na hraně';
    else verdict = 'nevyplatí se';

    rows.push({
      dotaz, updatedAt: s?.vytvoreno ?? null, listings: s?.pocet ?? 0, total: s?.celkem ?? 0,
      medianCzk, p25Czk: czk(s?.p25_eur), p75Czk: czk(s?.p75_eur), minCzk: czk(s?.min_eur), maxCzk: czk(s?.max_eur),
      trendPct, trendDays, netSellCzk, maxBuyCzk, buyRefCzk, buyRefSource, roomCzk, verdict, deals, own,
    });
  }

  const rank: Record<WatchRow['verdict'], number> = { 'vyplatí se': 0, 'na hraně': 1, 'nevyplatí se': 2, 'málo dat': 3, 'čeká na data': 4 };
  rows.sort((a, b) => rank[a.verdict] - rank[b.verdict] || (b.roomCzk ?? -1e9) - (a.roomCzk ?? -1e9));
  const suggestions = WATCH_SUGGESTIONS.filter(sg => !list.includes(normQuery(sg)) && !list.some(l => fold(l) === fold(sg)));
  return { rows, assume, suggestions, busy: watchBusy(), max: MAX_WATCH };
}

export type WatchBoard = Awaited<ReturnType<typeof watchBoard>>;
