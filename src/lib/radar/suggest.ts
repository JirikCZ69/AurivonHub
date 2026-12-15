/**
 * Watch Radar — navržené značky (fáze 5). Jen lokální výpočet z dat, která radar už má (žádná síť).
 *
 * Pro každou značku (a řadu, kde jsou data) porovná:
 *  - prodej po opravě: prodané funkční kusy z Aukra (+ bez uvedeného stavu s nižší vahou) + vaše prodané flipy
 *    (stejná data i stejné míchání vlastních prodejů jako ocenění kandidátů),
 *  - nákup nefunkčního kusu až k vám: prodané nefunkční z Aukra (+ obvyklé poštovné a poplatek) + vaše nákupy;
 *    když jich je málo, dnešní nabídky Kup teď nefunkčních kusů (ty jdou opravdu koupit),
 *  - prodejnost: kolik skončených aukcí funkčních kusů se opravdu prodalo,
 *  - nabídku: kolik nefunkčních kusů je teď v prodeji a kolik jich přibude za týden,
 *  - levné kusy: kolik aukcí nefunkčních kusů týdně skončilo tak levně, že by se vyplatily (zisk se dělá na levném
 *    konci, ne na mediánu — data 2026-12: obecný Prim se v mediánu nevyplatí, ale levné kusy ano).
 * Navrhne jen to, co vychází se ziskem i při opatrném odhadu; každé číslo nese, z kolika kusů je.
 */
import prisma from '@/lib/prisma';
import { radarConfig } from '@/lib/radar/collector';
import { modelLabel } from '@/lib/radar/model';
import { aukroBuyerFee, isCandidateStav, WORKING_STAV } from '@/lib/radar/normalize';
import { buildComps, photoCount, radarAssumptions } from '@/lib/radar/valuate';
import { PREMIUM_RADY, priceStats, sellStats, type Assume, type Comp } from '@/lib/radar/valuation';

const DAY = 86400_000;
const WORKING: readonly string[] = WORKING_STAV;
const r0 = (x: number) => Math.round(x);

export type SuggestVerdikt = 'NAVRH' | 'SLIBNE' | 'TENKE' | 'NEVYPLATI' | 'MALO_DAT';
export type Jistota = 'dobra' | 'stredni' | 'nizka';

export type SuggestInput = {
  sold: Comp[];
  buys: Comp[];
  /** Aktivní nefunkční kusy Kup teď (mimo „Mimo"): cena až k vám. */
  offers: { znacka: string; rada: string | null; cena: number; kdy: Date }[];
  /** Aktivní nefunkční celé náramkové hodinky (nabídka na trhu). */
  candidates: { znacka: string; rada: string | null; verdikt: string | null; prvni: Date }[];
  /** Skončené aukce / nabídky funkčních kusů na Aukru: prodalo se? */
  outcomes: { znacka: string; rada: string | null; prodano: boolean }[];
  /** Obvyklé poštovné nefunkčního kusu na Aukru (Kč), null = neznámé. */
  shipCzk: number | null;
  /** Kdy radar začal sbírat (první viděná nabídka). */
  since: Date | null;
};

export type SuggestRow = {
  klic: string; znacka: string; rada: string | null; nazev: string; sledovana: boolean;
  prodej: { nizky: number; stred: number; vysoky: number; pocet: number; vlastni: number } | null;
  nakup: { stred: number; pocet: number; zdroj: 'prodeje' | 'nabidky' } | null;
  zisk: { nizky: number; stredni: number; marzePct: number } | null;
  prodejnost: { prodano: number; celkem: number } | null;
  nabidka: { aktivni: number; doporucene: number; zaTyden: number | null };
  nadLimit: boolean;
  /** Prodané nefunkční kusy (Aukro), které skončily do `hranice` (nákup až k vám, kdy vychází cílový zisk). */
  levne: { pocet: number; zaTyden: number | null; hranice: number } | null;
  verdikt: SuggestVerdikt; jistota: Jistota; duvod: string;
};
export type SuggestBrand = SuggestRow & { rady: SuggestRow[] };

const RANK: Record<SuggestVerdikt, number> = { NAVRH: 0, SLIBNE: 1, TENKE: 2, NEVYPLATI: 3, MALO_DAT: 4 };
/** Pod tímto podílem prodaných aukcí se značka prodává pomalu (a peníze v ní leží). */
const SLOW_SELL_THROUGH = 0.35;
/** Od kolika levných kusů týdně stojí za to značku hlídat, i když se v mediánu nevyplatí. */
const CHEAP_PER_WEEK = 1;
const kc = (n: number) => `${r0(n).toLocaleString('cs-CZ')} Kč`;

type Match = (x: { znacka: string; rada: string | null }) => boolean;

/** Nákupní kusy s cenou až k vám: Aukro = konečná cena + poštovné + poplatek kupujícího, vaše nákupy už jsou celkové. */
function landedBuys(buys: Comp[], shipCzk: number | null): Comp[] {
  return buys.map(c => (c.zdroj === 'AUKRO' ? { ...c, cena: c.cena + (shipCzk ?? 0) + aukroBuyerFee(c.cena) } : c));
}

/** Přibude za týden: měří se až od druhého dne sběru (první průchod načte všechno najednou, to není přírůstek). */
function perWeek(prvni: Date[], since: Date | null, now: Date): number | null {
  if (!since) return null;
  const from = Math.max(since.getTime() + DAY, now.getTime() - 7 * DAY);
  const days = (now.getTime() - from) / DAY;
  if (days < 2) return null;
  return Math.round((prvni.filter(d => d.getTime() >= from).length / days) * 7);
}

function evaluate(
  key: { znacka: string; rada: string | null }, match: Match, d: SuggestInput & { landed: Comp[] }, a: Assume, watched: string[], now: Date,
): SuggestRow {
  const soldM = d.sold.filter(match);
  // Stejné rozpětí jako u kandidátů: vlastní prodeje posunou Aukro (sellStats, α = vlastní/(vlastní + 2)).
  const sale = sellStats(soldM, now);
  const buysM = d.landed.filter(match);
  const buyFromSales = buysM.length >= 2 ? priceStats(buysM, now) : null;
  const offersM = d.offers.filter(match);
  const buyFromOffers = !buyFromSales && offersM.length >= 3
    ? priceStats(offersM.map(o => ({ znacka: o.znacka, rada: o.rada, kalibr: null, strojek: 'NEZNAMY', cena: o.cena, kdy: o.kdy, zdroj: 'NABIDKA' as const })), now)
    : null;
  // Z nabídek se bere levnější čtvrtina: rozumný kupec bere levné kusy, drahé nabídky často nikdo nekoupí.
  const buyPrice = buyFromSales ? buyFromSales.p50 : buyFromOffers ? buyFromOffers.p25 : null;
  const outs = d.outcomes.filter(match);
  const cands = d.candidates.filter(match).filter(c => c.verdikt !== 'MIMO');

  const row: SuggestRow = {
    klic: key.rada ? `${key.znacka}|${key.rada}` : key.znacka,
    znacka: key.znacka, rada: key.rada,
    nazev: modelLabel({ znacka: key.znacka, rada: key.rada, kalibr: null }),
    sledovana: watched.includes(key.znacka),
    prodej: sale ? { nizky: r0(sale.p25), stred: r0(sale.p50), vysoky: r0(sale.p75), pocet: soldM.length, vlastni: soldM.filter(c => c.zdroj === 'VLASTNI').length } : null,
    nakup: buyPrice != null ? { stred: r0(buyPrice), pocet: buyFromSales ? buysM.length : offersM.length, zdroj: buyFromSales ? 'prodeje' : 'nabidky' } : null,
    zisk: null,
    prodejnost: outs.length ? { prodano: outs.filter(o => o.prodano).length, celkem: outs.length } : null,
    nabidka: {
      aktivni: cands.length,
      doporucene: cands.filter(c => c.verdikt === 'VYHODNE' || c.verdikt === 'NA_HRANE').length,
      zaTyden: perWeek(cands.map(c => c.prvni), d.since, now),
    },
    nadLimit: buyPrice != null && buyPrice > a.limitCzk,
    levne: null,
    verdikt: 'MALO_DAT', jistota: 'nizka', duvod: '',
  };

  if (!sale || buyPrice == null) {
    const miss = [
      !sale && 'žádný prodaný funkční kus',
      buyPrice == null && `cena nefunkčních kusů (prodané ${buysM.length}/2 nebo nabídky Kup teď ${offersM.length}/3)`,
    ].filter(Boolean);
    return { ...row, duvod: `Zatím málo dat: ${miss.join(', ')}.` };
  }

  const fee = a.poplatkyPct / 100, rez = a.rezervaPct / 100;
  const cost = (sell: number) => a.servis + sell * (fee + rez);
  const stredni = sale.p50 - cost(sale.p50) - buyPrice;
  const nizky = sale.p25 - cost(sale.p25) - buyPrice;
  row.zisk = { nizky: r0(nizky), stredni: r0(stredni), marzePct: Math.round((stredni / sale.p50) * 100) };
  row.levne = cheapDeals(sale, d.landed.filter(c => c.zdroj === 'AUKRO').filter(match), cost, a, d.since, now);

  const saleN = soldM.length;
  const buyN = row.nakup!.pocet;
  row.jistota = saleN >= 8 && buyFromSales && buyN >= 5 ? 'dobra' : saleN >= 4 && buyN >= 3 ? 'stredni' : 'nizka';

  const rate = row.prodejnost && row.prodejnost.celkem >= 5 ? row.prodejnost.prodano / row.prodejnost.celkem : null;
  const why: string[] = [];
  let v: SuggestVerdikt;
  const nums = `po opravě obvykle ${kc(sale.p50)}, nefunkční ${kc(buyPrice)} → zisk ${kc(stredni)} (opatrně ${kc(nizky)})`;
  if (stredni >= a.cilZisk && nizky > 0) { v = 'NAVRH'; why.push(nums); }
  else if (stredni >= 0) { v = 'TENKE'; why.push(`${nums} — pod cílem ${kc(a.cilZisk)}`); }
  else { v = 'NEVYPLATI'; why.push(`${nums} — po servisu a poplatcích prodělek`); }
  // V mediánu se nevyplatí, ale levné kusy chodí pravidelně → hlídat a přihazovat jen do max. příhozu.
  const cheap = row.levne;
  if ((v === 'TENKE' || v === 'NEVYPLATI') && cheap?.zaTyden != null && cheap.zaTyden >= CHEAP_PER_WEEK && saleN >= 4) {
    v = 'SLIBNE';
    why.push(`v průměru ne, ale ~${String(cheap.zaTyden).replace('.', ',')} ks týdně skončí do ${kc(cheap.hranice)} — přihazuj jen do max. příhozu`);
  } else if (cheap && cheap.pocet > 0 && v !== 'NAVRH') {
    why.push(`levně (do ${kc(cheap.hranice)}) skončilo ${cheap.pocet} z ${d.landed.filter(c => c.zdroj === 'AUKRO').filter(match).length} aukcí`);
  }
  if (rate !== null && rate < SLOW_SELL_THROUGH) {
    if (v === 'NAVRH') v = 'TENKE';
    why.push(`prodá se jen ${row.prodejnost!.prodano} z ${row.prodejnost!.celkem} aukcí — peníze v nich leží`);
  }
  if (v === 'NAVRH' && row.jistota === 'nizka') {
    v = 'SLIBNE';
    why.push(`zatím jen ${saleN} ${saleN === 1 ? 'prodej' : 'prodeje'} a ${buyN} ${row.nakup!.zdroj === 'prodeje' ? 'nákupů' : 'nabídek'} — počkej na víc dat`);
  }
  if (!buyFromSales) why.push('nákup podle levnější čtvrtiny dnešních nabídek Kup teď (prodané nefunkční kusy zatím chybí)');
  if (row.nadLimit) why.push(`nefunkční kusy stojí obvykle nad tvůj limit ${kc(a.limitCzk)}`);
  if (v === 'NAVRH' && cands.length === 0) why.push('teď ale žádný nefunkční kus v nabídce');
  return { ...row, verdikt: v, duvod: why.join('; ') + '.' };
}

/** Navržené značky a řady (čistá funkce, testovatelná bez DB). */
export function suggestBrands(d: SuggestInput, a: Assume, watched: string[], now = new Date()): SuggestBrand[] {
  const data = { ...d, landed: landedBuys(d.buys, d.shipCzk) };
  const brands = new Set<string>();
  for (const x of [...d.sold, ...d.buys, ...d.candidates]) if (x.znacka) brands.add(x.znacka);

  const out: SuggestBrand[] = [];
  for (const b of brands) {
    // Značka bez prestižních řad (prodaný King Seiko neříká nic o běžném Seiku) — ty mají vlastní řádek.
    const brandRow = evaluate({ znacka: b, rada: null }, x => x.znacka === b && !(x.rada && PREMIUM_RADY.has(x.rada)), data, a, watched, now);
    const rady = new Set<string>();
    for (const x of [...d.sold, ...d.candidates]) if (x.znacka === b && x.rada) rady.add(x.rada);
    const rows = [...rady]
      .filter(r => d.sold.filter(c => c.znacka === b && c.rada === r).length >= 2 || PREMIUM_RADY.has(r))
      .map(r => evaluate({ znacka: b, rada: r }, x => x.znacka === b && x.rada === r, data, a, watched, now))
      .filter(r => r.prodej || r.nabidka.aktivni > 0)
      .sort(byRank);
    // Bez prodejů i bez nabídky (jen jeden starý nákup) nemá řádek co říct.
    if (!brandRow.prodej && brandRow.nabidka.aktivni === 0 && !rows.length) continue;
    out.push({ ...brandRow, rady: rows });
  }
  return out.sort(byRank);
}

/**
 * Levné kusy: prodané nefunkční aukce, u kterých nákup až k vám nepřesáhl rozpočet (při obvyklé prodejní ceně zbyde
 * cílový zisk a při spodní není prodělek — stejné pravidlo jako max. příhoz u kandidátů). Za týden = od začátku sběru.
 */
function cheapDeals(sale: { p25: number; p50: number }, landed: Comp[], cost: (s: number) => number, a: Assume, since: Date | null, now: Date) {
  const hranice = Math.min(sale.p50 - cost(sale.p50) - a.cilZisk, sale.p25 - cost(sale.p25), a.limitCzk);
  if (!(hranice > 0)) return { pocet: 0, zaTyden: null, hranice: 0 };
  const pocet = landed.filter(c => c.cena <= hranice).length;
  const weeks = since ? (now.getTime() - since.getTime()) / (7 * DAY) : 0;
  return { pocet, zaTyden: weeks >= 1 ? Math.round((pocet / weeks) * 10) / 10 : null, hranice: r0(hranice) };
}

function byRank(x: SuggestRow, y: SuggestRow) {
  return RANK[x.verdikt] - RANK[y.verdikt]
    || (y.levne?.zaTyden ?? 0) - (x.levne?.zaTyden ?? 0)
    || (y.zisk?.stredni ?? -Infinity) - (x.zisk?.stredni ?? -Infinity)
    || (y.prodej?.pocet ?? 0) - (x.prodej?.pocet ?? 0)
    || y.nabidka.aktivni - x.nabidka.aktivni
    || x.znacka.localeCompare(y.znacka);
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((p, q) => p - q), m = s.length / 2;
  return s.length % 2 ? s[Math.floor(m)] : (s[m - 1] + s[m]) / 2;
};

/** Navržené značky z dat v DB (pro záložku Radar → Značky). */
export async function radarSuggestions(now = new Date()) {
  const cfg = await radarConfig();
  const [assume, rows, first] = await Promise.all([
    radarAssumptions(cfg.limitCzk),
    prisma.radarNabidka.findMany({
      where: { druh: 'HODINKY' },
      select: {
        stav: true, stav_kod: true, zdroj: true, format: true, prodejce: true, nazev: true, strojek: true,
        model_znacka: true, model_rada: true, model_kalibr: true, konecna_cena_czk: true, uzavreno_kdy: true, naposledy_videno: true,
        cena_czk: true, cena_kup_ted: true, celkem_czk: true, postovne: true, mena: true, kurz_czk: true, verdikt: true, prvni_videno: true, zakazka_id: true, fotky_json: true, detail_kdy: true,
      },
    }),
    prisma.radarNabidka.findFirst({ orderBy: { prvni_videno: 'asc' }, select: { prvni_videno: true } }),
  ]);
  const { sold, buys } = await buildComps(rows.map(r => ({ ...r, fotek: r.detail_kdy ? photoCount(r.fotky_json) : null })));
  // Kus, který jsi už koupil, není nabídka na trhu (inzerát může chvíli viset, než ho radar uzavře).
  // Kandidáti = stejná sada jako záložka Kandidáti (CANDIDATE_STAV). Ceny Kup teď jako „nákup nefunkčního" ale jen
  // u výslovně nefunkčních — kus bez uvedeného stavu může být funkční a jeho cena by nákup zkreslila.
  const activeBroken = rows.filter(r => r.stav === 'AKTIVNI' && isCandidateStav(r.stav_kod) && r.model_znacka && !r.zakazka_id);
  const shipCzk = median(activeBroken.filter(r => r.zdroj === 'AUKRO' && r.postovne != null).map(r => r.postovne! * (r.mena === 'CZK' ? 1 : (r.kurz_czk ?? 0))));

  const input: SuggestInput = {
    sold, buys, shipCzk, since: first?.prvni_videno ?? null,
    offers: activeBroken
      .filter(r => r.stav_kod === 'NEFUNKCNI' && r.format === 'KUP_TED' && r.verdikt !== 'MIMO' && (r.celkem_czk ?? r.cena_czk) > 0)
      .map(r => ({ znacka: r.model_znacka!, rada: r.model_rada, cena: (r.celkem_czk ?? r.cena_czk) + (r.postovne == null ? shipCzk ?? 0 : 0), kdy: r.naposledy_videno })),
    candidates: activeBroken.map(r => ({ znacka: r.model_znacka!, rada: r.model_rada, verdikt: r.verdikt, prvni: r.prvni_videno })),
    outcomes: rows
      .filter(r => r.zdroj === 'AUKRO' && WORKING.includes(r.stav_kod) && (r.stav === 'PRODANO' || r.stav === 'NEPRODANO') && r.model_znacka)
      .map(r => ({ znacka: r.model_znacka!, rada: r.model_rada, prodano: r.stav === 'PRODANO' })),
  };
  return {
    znacky: suggestBrands(input, assume, cfg.brands, now),
    sledovane: cfg.brands,
    predpoklady: assume,
    postovne: shipCzk != null ? r0(shipCzk) : null,
    sbiraOd: input.since?.toISOString() ?? null,
  };
}
export type RadarSuggestions = Awaited<ReturnType<typeof radarSuggestions>>;
