/**
 * Watch Radar — ocenění kandidátů (čisté funkce, testy v tests/radar.test.ts).
 *
 * Zisk = prodejní cena po opravě × (1 − poplatky) − nákup až k vám − servis − rezerva.
 *
 * Prodejní cena po opravě („sell"), od nejcennějších dat:
 *   1. vaše vlastní prodeje stejného modelu (váha 3),
 *   2. skutečně prodané funkční kusy z Aukra — konečné ceny (váha 1),
 *   3. nabídkové ceny funkčních kusů „Kup teď" (jen když prodeje chybí; jistota nižší). Když jsou u značky
 *      prodeje i nabídky, radar se naučí poměr „prodáno / nabízeno" a nabídky jím přepočte — nic se nehádá.
 * Konečná cena aukce („buy"): prodané nefunkční kusy z Aukra + vaše nákupy stejného modelu.
 * Shoda modelu od nejpřesnější: řada+kalibr → řada → kalibr → značka+strojek → značka.
 * Statistika: vážené kvantily na logaritmu ceny, novější prodeje váží víc (poločas 180 dní), odlehlé hodnoty pryč.
 * Řadí se podle OPATRNÉHO odhadu (spodní čtvrtina prodejních cen), ne podle optimistického.
 */
import type { Druh } from '@/lib/radar/model';
import { aukroBuyerFee } from '@/lib/radar/normalize';

export type Comp = {
  znacka: string; rada: string | null; kalibr: string | null; strojek: string;
  cena: number;            // Kč (u prodejů konečná cena zboží bez poštovného)
  kdy: Date;
  zdroj: 'VLASTNI' | 'AUKRO' | 'NABIDKA';
};

export type Assume = { servis: number; poplatkyPct: number; cilZisk: number; rezervaPct: number; limitCzk: number };

export type Candidate = {
  znacka: string | null; rada: string | null; kalibr: string | null; strojek: string; druh: Druh; jistotaModelu: number;
  zdroj: 'AUKRO' | 'EBAY'; format: string; cenaCzk: number; cenaKupTedCzk: number | null;
  postovneCzk: number | null; dovozDph: boolean; poplatekKupujici: number | null; kurz: number | null;
  maPopis: boolean;
  /** Popis zmiňuje chybějící díl (model.ts missingFromDescription). */
  chybiPopis?: { veta: string; jiste: boolean } | null;
  /** Díly, které AI na fotkách viděla chybět (vision.ts) — jen varování, AI se může mýlit. */
  chybiFoto?: string[];
};

export type Range = { nizky: number; stred: number; vysoky: number; pocet: number; uroven: number; zdroj: string };
export type Verdikt = 'VYHODNE' | 'NA_HRANE' | 'NEVYHODNE' | 'MALO_DAT' | 'NAD_LIMIT' | 'MIMO';

export type Valuation = {
  prodej: Range | null;
  konecna: number;          // odhad ceny zboží, za kterou se kus koupí (aukce: odhad konečného příhozu)
  konecnaZnama: boolean;    // u aukce: odhad z dat (true) / jen aktuální příhoz (false)
  nakup: number;            // až k vám (doprava, poplatek kupujícího, DPH)
  naklady: number;          // servis + rezerva + poplatky z prodeje (při spodním odhadu)
  ziskNizky: number | null;
  ziskStredni: number | null;
  maxPrihoz: number | null; // nejvyšší příhoz, při kterém zbyde cílový zisk (jen aukce)
  verdikt: Verdikt;
  jistota: number;          // 0–100
  duvod: string | null;     // vysvětlení verdiktu (MIMO, MALO_DAT, hrubý odhad, neznámý konec aukce)
};

const DAY = 86400_000;
const HALF_LIFE_DAYS = 180;
const W = { VLASTNI: 3, AUKRO: 1, NABIDKA: 1 } as const;
const r0 = (x: number) => Math.round(x);

// ── Statistika ─────────────────────────────────────────────────────────

/** Vážený kvantil (lineárně mezi body, váhy = podíl na kumulativní váze). */
export function weightedQuantile(values: { v: number; w: number }[], q: number): number {
  const s = [...values].filter(x => x.w > 0).sort((a, b) => a.v - b.v);
  if (!s.length) return NaN;
  if (s.length === 1) return s[0].v;
  const total = s.reduce((a, x) => a + x.w, 0);
  // Pozice bodu = střed jeho váhy; mezi středy lineárně.
  let acc = 0;
  const pos = s.map(x => { const p = (acc + x.w / 2) / total; acc += x.w; return p; });
  if (q <= pos[0]) return s[0].v;
  if (q >= pos[pos.length - 1]) return s[s.length - 1].v;
  for (let i = 1; i < s.length; i++) {
    if (q <= pos[i]) { const t = (q - pos[i - 1]) / (pos[i] - pos[i - 1]); return s[i - 1].v + t * (s[i].v - s[i - 1].v); }
  }
  return s[s.length - 1].v;
}

const recency = (kdy: Date, now: Date) => Math.pow(0.5, Math.max(0, now.getTime() - kdy.getTime()) / DAY / HALF_LIFE_DAYS);

/** Kvantily ceny ze srovnávacích kusů: log-cena, váhy (zdroj × stáří), od 5 kusů pryč odlehlé (1,5 × IQR). */
export function priceStats(comps: Comp[], now: Date) {
  let pts = comps.filter(c => c.cena > 0).map(c => ({ v: Math.log(c.cena), w: W[c.zdroj] * recency(c.kdy, now) }));
  if (pts.length >= 5) {
    const q1 = weightedQuantile(pts, 0.25), q3 = weightedQuantile(pts, 0.75), iqr = q3 - q1;
    pts = pts.filter(p => p.v >= q1 - 1.5 * iqr && p.v <= q3 + 1.5 * iqr);
  }
  if (!pts.length) return null;
  const ex = (q: number) => Math.exp(weightedQuantile(pts, q));
  return { p25: ex(0.25), p50: ex(0.5), p75: ex(0.75), n: pts.length, w: pts.reduce((a, p) => a + p.w, 0) };
}

// ── Shoda modelu ───────────────────────────────────────────────────────

type Level = { uroven: number; nazev: string; match: (c: Comp) => boolean };
export const PREMIUM_RADY = new Set(['grand seiko', 'king seiko', 'lord matic']);

export function levelsFor(k: Pick<Candidate, 'znacka' | 'rada' | 'kalibr' | 'strojek'>): Level[] {
  if (!k.znacka) return [];
  const b = (c: Comp) => c.znacka === k.znacka;
  const out: Level[] = [];
  if (k.rada && k.kalibr) out.push({ uroven: 1, nazev: 'stejná řada i kalibr', match: c => b(c) && c.rada === k.rada && c.kalibr === k.kalibr });
  if (k.rada) out.push({ uroven: 2, nazev: 'stejná řada', match: c => b(c) && c.rada === k.rada });
  if (k.kalibr) out.push({ uroven: 3, nazev: 'stejný kalibr', match: c => b(c) && c.kalibr === k.kalibr });
  // Na hrubých úrovních (značka) se nesrovnává s prestižními řadami — prodaný King Seiko neříká nic o běžném Seiku.
  const coarse = (c: Comp) => b(c) && !(c.rada && PREMIUM_RADY.has(c.rada) && c.rada !== k.rada);
  if (k.strojek === 'AUTOMAT' || k.strojek === 'RUCNI') out.push({ uroven: 4, nazev: k.strojek === 'AUTOMAT' ? 'značka, automat' : 'značka, ruční nátah', match: c => coarse(c) && c.strojek === k.strojek });
  out.push({ uroven: 5, nazev: 'jen značka', match: coarse });
  return out;
}

/** Stačí data? Prodeje: aspoň 2 kusy a váha ≥ 3 (= 1 vlastní prodej + 1 další, nebo 3 z Aukra). Nabídky: aspoň 4. */
const enoughSold = (cs: Comp[]) => cs.length >= 2 && cs.reduce((a, c) => a + W[c.zdroj], 0) >= 3;
const ENOUGH_ASKS = 4;
const BRAND_BUYS_MIN = 5;
/** Pod touto jistotou se „výhodné" neukáže jako jisté — odhad je jen podle značky / z pár kusů. */
export const MIN_JISTOTA_VYHODNE = 35;

/**
 * Poměr „skutečně prodáno / nabízeno" naučený z dat značky (medián prodejů / medián nabídek, každé aspoň 6).
 * Bez dat null → nabídky se použijí bez přepočtu, ale s nízkou jistotou.
 */
export function learnAskRatio(sold: Comp[], asks: Comp[], znacka: string, now: Date): number | null {
  const s = priceStats(sold.filter(c => c.znacka === znacka), now);
  const a = priceStats(asks.filter(c => c.znacka === znacka), now);
  if (!s || !a || s.n < 6 || a.n < 6) return null;
  const r = s.p50 / a.p50;
  return Number.isFinite(r) ? Math.min(1.2, Math.max(0.4, r)) : null;
}

/** Prodejní cena po opravě pro kandidáta. */
export function estimateSell(k: Candidate, sold: Comp[], asks: Comp[], now: Date, askRatio: number | null): Range | null {
  for (const lv of levelsFor(k)) {
    const s = sold.filter(lv.match);
    if (enoughSold(s)) {
      const st = priceStats(s, now)!;
      const own = s.filter(c => c.zdroj === 'VLASTNI').length;
      return { nizky: r0(st.p25), stred: r0(st.p50), vysoky: r0(st.p75), pocet: s.length, uroven: lv.uroven,
        zdroj: `${own ? `vaše prodeje (${own})${s.length > own ? ' + ' : ''}` : ''}${s.length > own ? `prodáno na Aukru (${s.length - own})` : ''} · ${lv.nazev}` };
    }
    const a = asks.filter(lv.match);
    if (a.length >= ENOUGH_ASKS) {
      const st = priceStats(a, now)!;
      const f = askRatio ?? 1;
      return { nizky: r0(st.p25 * f), stred: r0(st.p50 * f), vysoky: r0(st.p75 * f), pocet: a.length, uroven: lv.uroven,
        zdroj: `nabídky Kup teď (${a.length})${askRatio ? ` × ${askRatio.toFixed(2)} (naučený poměr prodáno/nabízeno)` : ', neprodané ceny'} · ${lv.nazev}` };
    }
  }
  return null;
}

/** Odhad konečné ceny zboží nefunkčního kusu z prodaných nefunkčních kusů / vašich nákupů (medián). */
export function estimateBuy(k: Candidate, buys: Comp[], now: Date): { p50: number; n: number; uroven: number } | null {
  for (const lv of levelsFor(k)) {
    const b = buys.filter(lv.match);
    // „Jen značka" je hrubé → až od BRAND_BUYS_MIN kusů (nefunkční Primy se prodávají v úzkém pásmu, to stačí).
    if (lv.uroven === 5 ? b.length >= BRAND_BUYS_MIN : enoughSold(b)) { const st = priceStats(b, now)!; return { p50: st.p50, n: b.length, uroven: lv.uroven }; }
  }
  return null;
}

// ── Nákup až k vám ─────────────────────────────────────────────────────

/** Cena až k vám pro danou cenu zboží (Kč). */
export function landed(k: Candidate, itemCzk: number): number {
  const ship = k.postovneCzk ?? 0;
  if (k.zdroj === 'AUKRO') return itemCzk + ship + aukroBuyerFee(itemCzk);
  return (itemCzk + ship) * (k.dovozDph ? 1.21 : 1);
}

/** Nejvyšší cena zboží, při které nákup až k vám ≤ `budget` (inverze `landed`, Aukro poplatek do limitu lineární). */
export function maxItemPrice(k: Candidate, budget: number): number {
  const ship = k.postovneCzk ?? 0;
  if (budget <= ship) return 0;
  if (k.zdroj === 'AUKRO') {
    // budget = p + ship + min(limit, 5 + 0,05 p) → p = (budget − ship − 5) / 1,05 (dokud poplatek nepřekročí limit)
    let p = (budget - ship - 5) / 1.05;
    if (aukroBuyerFee(p) >= 500) p = budget - ship - 500;
    return Math.max(0, Math.floor(p));
  }
  return Math.max(0, Math.floor(budget / (k.dovozDph ? 1.21 : 1) - ship));
}

// ── Celek ──────────────────────────────────────────────────────────────

export function valuate(k: Candidate, data: { sold: Comp[]; asks: Comp[]; buys: Comp[]; askRatio: number | null }, a: Assume, now: Date): Valuation {
  const auction = k.format !== 'KUP_TED';
  const itemNow = !auction ? (k.cenaKupTedCzk ?? k.cenaCzk) : k.cenaCzk;
  const empty = (verdikt: Verdikt, duvod: string): Valuation => ({
    prodej: null, konecna: r0(itemNow), konecnaZnama: !auction, nakup: r0(landed(k, itemNow)), naklady: 0,
    ziskNizky: null, ziskStredni: null, maxPrihoz: null, verdikt, jistota: 0, duvod,
  });
  if (k.druh === 'KONVOLUT') return empty('MIMO', 'konvolut více kusů');
  if (k.druh === 'DIL') return empty('MIMO', 'samotný díl, ne celé hodinky');
  if (k.druh === 'NEKOMPLETNI') return empty('MIMO', 'podle názvu chybí podstatný díl');
  if (k.druh === 'DAMSKE' || k.druh === 'DETSKE') return empty('MIMO', k.druh === 'DAMSKE' ? 'dámské hodinky' : 'dětské hodinky');
  if (k.druh === 'KAPESNI') return empty('MIMO', 'kapesní hodinky');
  // Chybějící díl jasně napsaný v popisu = nekompletní, stejně jako v názvu. Citace, ať jde rozhodnutí ověřit.
  if (k.chybiPopis?.jiste) return empty('MIMO', `podle popisu chybí díl: „${k.chybiPopis.veta}"`);
  if (!k.znacka) return empty('MALO_DAT', 'značka nepoznána');

  // Konečná cena: aukce → max(aktuální příhoz, medián prodaných nefunkčních); Kup teď → cena.
  let konecna = itemNow, konecnaZnama = !auction;
  const buy = auction ? estimateBuy(k, data.buys, now) : null;
  if (buy) { konecna = Math.max(itemNow, buy.p50); konecnaZnama = true; }
  const nakup = landed(k, konecna);

  const prodej = estimateSell(k, data.sold, data.asks, now, data.askRatio);
  if (!prodej) return { ...empty('MALO_DAT', 'zatím žádné prodeje ani nabídky srovnatelných kusů'), konecna: r0(konecna), konecnaZnama, nakup: r0(nakup) };

  const fee = a.poplatkyPct / 100, rez = a.rezervaPct / 100;
  const cost = (sell: number) => a.servis + sell * rez + sell * fee;
  const ziskNizky = prodej.nizky - cost(prodej.nizky) - nakup;
  const ziskStredni = prodej.stred - cost(prodej.stred) - nakup;
  // Max. příhoz: nákup až k vám smí být nejvýš (spodní prodej − náklady − cílový zisk), a nikdy nad rozpočet.
  const maxPrihoz = auction ? Math.min(maxItemPrice(k, prodej.nizky - cost(prodej.nizky) - a.cilZisk), maxItemPrice(k, a.limitCzk)) : null;

  // Jistota: úroveň shody × druh dat × jistota modelu × (u aukce známá konečná cena) × popis × počet.
  const base = [0, 90, 80, 70, 55, 40][prodej.uroven];
  const sourceF = prodej.zdroj.startsWith('nabídky') ? (data.askRatio ? 0.75 : 0.6) : 1;
  const modelF = 0.5 + 0.5 * k.jistotaModelu;
  const buyF = auction && !konecnaZnama ? 0.8 : 1;
  const descF = k.zdroj === 'AUKRO' && !k.maPopis ? 0.9 : 1;
  const nF = prodej.pocet >= 8 ? 1 : prodej.pocet >= 4 ? 0.9 : 0.8;
  const missingF = k.chybiPopis ? 0.7 : 1; // jen výčet klíčových slov (jistý nález skončil výš jako MIMO)
  const photoF = k.chybiFoto?.length ? 0.6 : 1;
  const jistota = Math.round(base * sourceF * modelF * buyF * descF * nF * missingF * photoF);

  // Aukce bez odhadu konečné ceny: zisk při dnešním příhozu by byl klam (aukce za 1 Kč neskončí za 1 Kč).
  // Ukáže se jen max. příhoz a verdikt podle toho, jestli je ještě prostor přihazovat.
  const unknownEnd = auction && !konecnaZnama;
  let verdikt: Verdikt, duvod: string | null = null;
  if (nakup > a.limitCzk) verdikt = 'NAD_LIMIT';
  else if (unknownEnd) { verdikt = maxPrihoz! > itemNow ? 'VYHODNE' : 'NEVYHODNE'; duvod = `konečná cena aukce neznámá — přihazuj nejvýš do ${maxPrihoz!.toLocaleString('cs-CZ')} Kč`; }
  else if (ziskNizky >= a.cilZisk) verdikt = 'VYHODNE';
  else if (ziskNizky >= 0) verdikt = 'NA_HRANE';
  else verdikt = 'NEVYHODNE';
  if (verdikt === 'VYHODNE' && jistota < MIN_JISTOTA_VYHODNE) {
    verdikt = 'NA_HRANE';
    duvod = `vypadá výhodně, ale odhad je hrubý (${prodej.zdroj}) — ověř model${duvod ? `; ${duvod}` : ''}`;
  }
  if (k.chybiFoto?.length) {
    if (verdikt === 'VYHODNE') verdikt = 'NA_HRANE';
    duvod = `na fotkách podle AI chybí: ${k.chybiFoto.join(', ')} — ověř${duvod ? `; ${duvod}` : ''}`;
  }
  if (k.chybiPopis) {
    if (verdikt === 'VYHODNE') verdikt = 'NA_HRANE';
    duvod = `popis zmiňuje „${k.chybiPopis.veta}" (ve výčtu klíčových slov) — ověř na fotkách${duvod ? `; ${duvod}` : ''}`;
  }

  return {
    prodej, konecna: r0(konecna), konecnaZnama, nakup: r0(nakup), naklady: r0(cost(prodej.nizky)),
    ziskNizky: unknownEnd ? null : r0(ziskNizky), ziskStredni: unknownEnd ? null : r0(ziskStredni), maxPrihoz, verdikt, jistota, duvod,
  };
}
