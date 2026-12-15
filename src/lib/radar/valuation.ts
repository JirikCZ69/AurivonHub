/**
 * Watch Radar — ocenění kandidátů (čisté funkce, testy v tests/radarValuation.test.ts, backtest scripts/radar-backtest.ts).
 *
 * Zisk = prodejní cena po opravě × (1 − poplatky) − nákup až k vám − servis − rezerva.
 *
 * Sdružený model (2026-12-15, viz poolEstimate): log ceny = model + stav (+ fotky u konečné ceny aukce).
 *  - Všechny prodané kusy značky z Aukra (funkční, bez stavu, nefunkční) se přepočtou na „funkční" posunem stavu
 *    (u značky naučeným, z málo dat staženým ke společnému posunu všech značek).
 *  - Odhad se skládá od hrubé úrovně k jemné (značka → bez řady → automat/ruční → kalibr → řada → řada+kalibr);
 *    každá úroveň posune odhad ke svému mediánu s vahou n/(n + SHRINK_K) — empirický Bayes místo „první úrovně
 *    s dost daty". Kus bez rozpoznané řady se srovnává s kusy bez řady (prémiové řady ho nezvednou).
 *  - Pro každý stav se odhad ještě posune k mediánu kusů téhož stavu na jemných úrovních (REF_K).
 *  - Rozptyl (log) z dat, u stavu s málo kusy stažený k SIGMA_DEFAULT, + nejistota středu; spodní/horní odhad = ±0,674 σ.
 * Prodejní cena po opravě („sell"): model pro funkční kus s obvyklým počtem fotek; vaše vlastní prodeje = prémie
 *   vašeho prodejního kanálu proti trhu TÉHOŽ modelu, s vahou α = vlastní/(vlastní + 2). Bez funkčních prodejů:
 *   nabídky Kup teď (levnější čtvrtina × naučený poměr prodáno/nabízeno, jinak × 0,6); bez Aukra jen vaše prodeje.
 * Konečná cena aukce („buy"): model pro stav kandidáta (nefunkční / bez stavu) + vliv počtu fotek (sklon naučený
 *   z dat). Vaše nákupní ceny se nepočítají (nejsou to konečné ceny aukcí).
 * Šance vyhrát = P(konečná ≤ max. příhoz | konečná ≥ dnešní příhoz), log-normálně (σ × 1,15 na těžké chvosty).
 * Verdikt: VÝHODNÉ = při obvyklé (střední) prodejní ceně zbyde cílový zisk a ani při spodní nejsi v mínusu;
 *   u aukce navíc šance ≥ 30 %, NA HRANĚ ≥ 10 %.
 */
import { recognize, type Druh } from '@/lib/radar/model';
import { aukroBuyerFee, fold, WORKING_STAV } from '@/lib/radar/normalize';

export type Comp = {
  znacka: string; rada: string | null; kalibr: string | null; strojek: string;
  cena: number;            // Kč (u prodejů konečná cena zboží bez poštovného)
  kdy: Date;
  /** AUKRO_BEZ_STAVU = prodáno na Aukru, stav neuveden (funkční i nefunkční dohromady). */
  zdroj: 'VLASTNI' | 'AUKRO' | 'AUKRO_BEZ_STAVU' | 'NABIDKA';
  /** Počet fotek v inzerátu (z detailu); null/chybí = neznámo. Konečná cena aukce s počtem fotek roste. */
  fotek?: number | null;
};

export type Assume = { servis: number; poplatkyPct: number; cilZisk: number; rezervaPct: number; limitCzk: number };

export type Candidate = {
  znacka: string | null; rada: string | null; kalibr: string | null; strojek: string; druh: Druh; jistotaModelu: number;
  zdroj: 'AUKRO' | 'EBAY'; format: string; cenaCzk: number; cenaKupTedCzk: number | null;
  postovneCzk: number | null; dovozDph: boolean; poplatekKupujici: number | null; kurz: number | null;
  maPopis: boolean;
  /** Stav podle zdroje: NEZNAMY = neuveden (konečná cena z prodaných kusů bez stavu, nižší jistota). Výchozí NEFUNKCNI. */
  stav?: 'NEFUNKCNI' | 'NEZNAMY';
  /** Popis zmiňuje chybějící díl (model.ts missingFromDescription). */
  chybiPopis?: { veta: string; jiste: boolean } | null;
  /** Díly, které AI na fotkách viděla chybět (vision.ts) — jen varování, AI se může mýlit. */
  chybiFoto?: string[];
  /** Počet fotek v inzerátu (z detailu; bez detailu null). Upraví odhad konečné ceny aukce — viz FOTO_BETA. */
  fotek?: number | null;
};

export type Range = {
  nizky: number; stred: number; vysoky: number; pocet: number; uroven: number; zdroj: string;
  /** Rozptyl prodejní ceny (log), z něj p25/p75 a jistota. */
  sigma?: number;
};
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
  /** Aukce: podíl podobných skončených aukcí, které skončily na max. příhozu nebo níž (0–1); null = bez dat. */
  sance: number | null;
  verdikt: Verdikt;
  jistota: number;          // 0–100
  duvod: string | null;     // vysvětlení verdiktu (MIMO, MALO_DAT, hrubý odhad, neznámý konec aukce)
};

const DAY = 86400_000;
const HALF_LIFE_DAYS = 180;
const W = { VLASTNI: 3, AUKRO: 1, AUKRO_BEZ_STAVU: 0.5, NABIDKA: 1 } as const;
/** Kolik „vlastních prodejů navíc" odpovídá důvěře v Aukro: α = vlastní / (vlastní + OWN_PRIOR). */
export const OWN_PRIOR = 2;
/** Šance vyhrát aukci, od které je kus VÝHODNÝ (pod ní NA HRANĚ). */
export const MIN_SANCE_VYHODNE = 0.3;
/** Pod touto šancí není aukce ani „na hraně" (s max. příhozem by se skoro jistě prohrálo). */
export const MIN_SANCE_NA_HRANE = 0.1;
/**
 * Šance se počítá, jako by k podobným aukcím přibyly ještě 2 prohrané (váha 2): ze 3 kusů „pod max. příhozem"
 * nevyjde 100 %, ale 60 %. Backtest 2026-12-12: bez toho šance z pár kusů vycházela 50–90 %, vyhrála 1 z 5.
 */
export const CHANCE_PRIOR = 2;
/** Kus bez uvedeného stavu: jistota × tento faktor (může být nefunkční i funkční, nebo jen „nezkoušený"). */
export const NEZNAMY_JISTOTA_F = 0.8;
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

/**
 * Prodejní rozpětí s vlastními prodeji: Aukro dá tvar (p25/p50/p75), vlastní prodeje posunou celé rozpětí
 * k vašemu mediánu (geometrický průměr s váhou α = vlastní/(vlastní + OWN_PRIOR)). Bez Aukra jen vlastní data.
 */
export function sellStats(comps: Comp[], now: Date) {
  const own = comps.filter(c => c.zdroj === 'VLASTNI');
  const market = comps.filter(c => c.zdroj !== 'VLASTNI');
  const m = priceStats(market, now), o = priceStats(own, now);
  if (!m) return o ? { ...o, own: own.length, alfa: 1 } : null;
  if (!o) return { ...m, own: 0, alfa: 0 };
  const alfa = own.length / (own.length + OWN_PRIOR);
  const f = Math.exp(alfa * (Math.log(o.p50) - Math.log(m.p50)));
  return { p25: m.p25 * f, p50: m.p50 * f, p75: m.p75 * f, n: m.n + o.n, w: m.w + o.w, own: own.length, alfa };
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

/** Nabídky Kup teď stačí od 4 kusů (jen když chybí prodeje). */
const ENOUGH_ASKS = 4;
/** Pod touto jistotou se „výhodné" neukáže jako jisté — odhad je jen podle značky / z pár kusů. */
export const MIN_JISTOTA_VYHODNE = 35;
/**
 * Bez naučeného poměru prodáno/nabízeno: nabídky Kup teď jsou ceny, za které se kus NEPRODAL (a u drahých značek
 * často přemrštěné). Bere se proto jen levnější čtvrtina nabídek × tento poměr — nabídky smí odhad brzdit, ne zvedat.
 */
export const DEFAULT_ASK_RATIO = 0.6;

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

// ── Sdružený odhad (empirický Bayes) ───────────────────────────────────
//
// Cena kusu v logaritmu = model + stav. Všechny prodané kusy značky (funkční, bez stavu, nefunkční) se přepočtou
// na „funkční" posunem stavu (o kolik se u značky prodávají levněji než funkční; z málo dat se posun stáhne
// ke společnému posunu všech značek). Pak se odhad skládá od hrubé úrovně k jemné: každá jemnější úroveň
// (bez řady → automat/ruční → kalibr → řada → řada+kalibr) posune odhad ke svému mediánu s vahou n/(n + SHRINK_K).
// Výhoda proti „první úrovni s dost daty": nic se neztratí (3 prodané Primy Sport se nepřebijí 200 Primy),
// a odhad prodeje i konečné ceny stojí na stejném modelu — prémiová řada má vyšší prodej I vyšší konečnou cenu.

type Cond = 'W' | 'NZ' | 'NF';
type Pt = { c: Comp; cond: Cond; v: number; w: number };
/** Odchylka počtu fotek od obvyklých 5 (log); neznámý počet = 0. */
const fotoX = (n: number | null | undefined) => (n && n > 0 ? Math.log(Math.min(n, 15) / 5) : 0);
/** Vliv fotek se učí z dat (sklon log ceny na log počtu fotek) a stahuje k 0: β · n/(n + FOTO_K). */
const FOTO_K = 40;
/** Váha jemnější úrovně = n / (n + SHRINK_K). */
export const SHRINK_K = 3;
/** Posun k mediánu kusů téhož stavu: váha n / (n + REF_K) (opatrněji než úrovně — backtest: 3 / 8 / 20 bez rozdílu). */
const REF_K = 8;
/** Posun stavu u značky: (n·vlastní + OFF_K·společný) / (n + OFF_K). */
const OFF_K = 6;
/** Společný posun stavu proti funkčním kusům (log), když nejsou data: bez stavu ≈ −0,2, nefunkční ≈ −0,6. */
const OFF_DEFAULT: Record<Cond, number> = { W: 0, NZ: -0.2, NF: -0.6 };
const Z25 = 0.674;

function pointsOf(data: ValuateData, now: Date, ownBuys: boolean): Pt[] {
  const out: Pt[] = [];
  const add = (c: Comp, cond: Cond) => { if (c.cena > 0) out.push({ c, cond, v: Math.log(c.cena), w: recency(c.kdy, now) }); };
  let nz = false;
  for (const c of data.sold) {
    if (c.zdroj === 'AUKRO') add(c, 'W');
    else if (c.zdroj === 'AUKRO_BEZ_STAVU') { add(c, 'NZ'); nz = true; }
  }
  if (!nz) for (const c of data.buysNeznamy ?? []) add(c, 'NZ');
  for (const c of data.buys) if (c.zdroj !== 'VLASTNI' || ownBuys) add(c, 'NF');
  return out;
}

const wMedian = (pts: { v: number; w: number }[]) => weightedQuantile(pts, 0.5);
/** Robustní směrodatná odchylka (vážené IQR / 1,349); null pod 4 kusy. */
const wSigma = (pts: { v: number; w: number }[]) => pts.length >= 4 ? (weightedQuantile(pts, 0.75) - weightedQuantile(pts, 0.25)) / 1.349 : null;
const wSum = (pts: { w: number }[]) => pts.reduce((a, p) => a + p.w, 0);

/** Společné posuny stavu (všechny značky, kde je aspoň 3 + 3 kusů), vážené menším z počtů; + vliv fotek (beta). */
const globalOffCache = new WeakMap<object, Record<Cond, number> & { beta: number; fotoW: number }>();
function globalOffsets(pts: Pt[], key: object): Record<Cond, number> & { beta: number; fotoW: number } {
  const hit = globalOffCache.get(key);
  if (hit) return hit;
  const by = new Map<string, Pt[]>();
  for (const p of pts) { const a = by.get(p.c.znacka) ?? []; a.push(p); by.set(p.c.znacka, a); }
  const res: Record<Cond, number> & { beta: number; fotoW: number } = { ...OFF_DEFAULT, beta: 0, fotoW: 0 };
  // Fotky: v každé skupině (značka × stav) odchylky od mediánu skupiny proti log(fotek) → společný sklon.
  let sxy = 0, sxx = 0, nf = 0;
  for (const arr of by.values()) for (const cond of ['W', 'NZ', 'NF'] as const) {
    const g = arr.filter(p => p.cond === cond && p.c.fotek);
    if (g.length < 4) continue;
    const m = wMedian(g), mx = g.reduce((a, p) => a + fotoX(p.c.fotek), 0) / g.length;
    for (const p of g) { const x = fotoX(p.c.fotek) - mx; sxy += x * (p.v - m); sxx += x * x; nf++; }
  }
  res.beta = nf && sxx > 0 ? Math.max(0, Math.min(1, sxy / sxx)) * nf / (nf + FOTO_K) : 0;
  // Prodejní cena se počítá pro inzerát s obvyklým počtem fotek prodaných funkčních kusů.
  const fw = pts.filter(p => p.cond === 'W' && p.c.fotek).map(p => ({ v: fotoX(p.c.fotek), w: 1 }));
  res.fotoW = fw.length ? wMedian(fw) : 0;
  // Posuny stavu z cen očištěných o fotky (nefunkční kusy mívají méně fotek — nepočítat to dvakrát).
  const adj = (ps: Pt[]) => ps.map(p => ({ v: p.v - res.beta * fotoX(p.c.fotek), w: p.w }));
  for (const cond of ['NZ', 'NF'] as const) {
    let num = 0, den = 0;
    for (const arr of by.values()) {
      const w = arr.filter(p => p.cond === 'W'), x = arr.filter(p => p.cond === cond);
      if (w.length < 3 || x.length < 3) continue;
      const n = Math.min(w.length, x.length);
      num += n * (wMedian(adj(x)) - wMedian(adj(w))); den += n;
    }
    // I společný posun se stáhne k výchozímu (málo značek = málo jistoty).
    res[cond] = (num + OFF_K * OFF_DEFAULT[cond]) / (den + OFF_K);
  }
  globalOffCache.set(key, res);
  return res;
}

type Chain = { uroven: number; nazev: string; match: (c: Comp) => boolean }[];
/** Úrovně od hrubé k jemné. Kus bez rozpoznané řady se srovnává hlavně s kusy bez řady (prémiové řady ho nezvednou). */
function chainFor(k: Pick<Candidate, 'znacka' | 'rada' | 'kalibr' | 'strojek'>): Chain {
  const lv = levelsFor(k);
  if (!lv.length) return [];
  const coarse = lv[lv.length - 1].match;
  const out: Chain = [{ uroven: 5, nazev: 'jen značka', match: coarse }];
  const plain = (c: Comp) => coarse(c) && !c.rada;
  if (!k.rada) out.push({ uroven: 5, nazev: 'značka, bez řady', match: plain });
  if (k.strojek === 'AUTOMAT' || k.strojek === 'RUCNI') {
    const s = k.strojek;
    out.push({ uroven: 4, nazev: s === 'AUTOMAT' ? 'značka, automat' : 'značka, ruční nátah', match: c => (k.rada ? coarse(c) : plain(c)) && c.strojek === s });
  }
  for (const l of [...lv].reverse()) if (l.uroven <= 3) out.push(l);
  return out;
}

export type PoolEstimate = {
  /** log ceny pro funkční kus (přepočteno ze všech stavů). */
  mu: number;
  /** log ceny podle stavu (sdružený odhad posunutý k mediánu kusů téhož stavu na jemných úrovních). */
  muStav: Record<Cond, number>;
  /** Rozptyl ceny jednoho funkčního kusu kolem odhadu (log, včetně nejistoty odhadu). */
  sigma: number;
  /** Totéž podle stavu (málo kusů daného stavu = širší). */
  sigmaStav: Record<Cond, number>;
  /** Posuny stavu proti funkčnímu kusu (log). */
  off: Record<Cond, number>;
  /** Vliv počtu fotek na cenu (log na log). */
  beta: number;
  /** Obvyklý počet fotek prodaných funkčních kusů (log odchylka od 5). */
  fotoW: number;
  uroven: number; nazev: string;
  /** Počet kusů na nahlášené úrovni / celkem u značky; podle stavu (celá značka). */
  n: number; nZnacka: number; nStav: Record<Cond, number>;
  comps: Pt[];
};

function poolEstimate(k: Candidate, data: ValuateData, now: Date, opts: { ownBuys?: boolean } = {}): PoolEstimate | null {
  const chain = chainFor(k);
  if (!chain.length) return null;
  const all = pointsOf(data, now, opts.ownBuys ?? false);
  const g = globalOffsets(all, data.sold);
  const brand = all.filter(p => chain[0].match(p.c));
  if (!brand.length) return null;
  const W_ = brand.filter(p => p.cond === 'W');
  const beta = g.beta;
  const adj = (ps: Pt[]) => ps.map(p => ({ v: p.v - beta * fotoX(p.c.fotek), w: p.w }));
  const off: Record<Cond, number> = { W: 0, NZ: g.NZ, NF: g.NF };
  for (const cond of ['NZ', 'NF'] as const) {
    const x = brand.filter(p => p.cond === cond);
    if (x.length && W_.length) { const n = Math.min(x.length, W_.length); off[cond] = (n * (wMedian(adj(x)) - wMedian(adj(W_))) + OFF_K * g[cond]) / (n + OFF_K); }
  }
  const norm = (ps: Pt[]) => ps.map(p => ({ v: p.v - off[p.cond] - beta * fotoX(p.c.fotek), w: p.w }));
  let mu = NaN, sigma = NaN, uroven = 5, nazev = chain[0].nazev, n = 0;
  for (const lv of chain) {
    const ps = norm(brand.filter(p => lv.match(p.c)));
    if (!ps.length) continue;
    const m = wMedian(ps), s = wSigma(ps), w = wSum(ps);
    if (Number.isNaN(mu)) { mu = m; sigma = s ?? NaN; n = ps.length; continue; }
    const a = w / (w + SHRINK_K);
    mu = a * m + (1 - a) * mu;
    if (s != null) sigma = Number.isNaN(sigma) ? s : a * s + (1 - a) * sigma;
    if (ps.length >= SHRINK_K) { uroven = lv.uroven; nazev = lv.nazev; n = ps.length; }
  }
  if (Number.isNaN(mu)) return null;
  if (Number.isNaN(sigma)) sigma = SIGMA_DEFAULT;
  // Posun stavu nemusí být u každé řady stejný: odhad pro každý stav se ještě posune k mediánu kusů TOHO stavu
  // na jemných úrovních (váha n/(n + REF_K)). Prim Sport nefunkční se tak řídí hlavně
  // prodanými nefunkčními Sporty, když jich je dost, a sdružený odhad jen doplní, když jich je málo.
  const muStav = {} as Record<Cond, number>;
  for (const cond of ['W', 'NZ', 'NF'] as const) {
    let m = mu + off[cond];
    for (const lv of chain.slice(1)) {
      const ps = adj(brand.filter(p => p.cond === cond && lv.match(p.c)));
      if (!ps.length) continue;
      const w = wSum(ps), a = w / (w + REF_K);
      m = a * wMedian(ps) + (1 - a) * m;
    }
    muStav[cond] = m;
  }
  const nStav = { W: W_.length, NZ: brand.filter(p => p.cond === 'NZ').length, NF: brand.filter(p => p.cond === 'NF').length };
  // Rozptyl pro každý stav: z málo kusů téhož stavu se rozptyl nedá poznat → stáhne se k SIGMA_DEFAULT;
  // nejistota odhadu středu se přičte (víc dat = užší). Nikdy pod SIGMA_MIN (ani stejné modely se neprodávají za stejno).
  const sigmaStav = {} as Record<Cond, number>;
  for (const cond of ['W', 'NZ', 'NF'] as const) {
    const ns = nStav[cond];
    const s2 = (ns * sigma * sigma + SHRINK_K * SIGMA_DEFAULT * SIGMA_DEFAULT) / (ns + SHRINK_K);
    sigmaStav[cond] = Math.max(SIGMA_MIN, Math.sqrt(s2 * (1 + 1 / (Math.min(ns, n) + SHRINK_K))));
  }
  const sPred = sigmaStav.W;
  return { mu, muStav, sigma: sPred, sigmaStav, off, beta, fotoW: g.fotoW, uroven, nazev, n, nZnacka: brand.length, nStav, comps: brand };
}
/** Rozptyl ceny (log), když je kusů málo na jeho výpočet. Backtest 2026-12-15: u značek ~0,7–1,1. */
const SIGMA_DEFAULT = 0.9;
const SIGMA_MIN = 0.2;

/** Prodejní cena po opravě pro kandidáta. `extra` = nákupy (nefunkční) pro sdružený odhad. */
export function estimateSell(k: Candidate, sold: Comp[], asks: Comp[], now: Date, askRatio: number | null, extra?: Pick<ValuateData, 'buys' | 'buysNeznamy'>): Range | null {
  const data: ValuateData = { sold, asks, buys: extra?.buys ?? [], buysNeznamy: extra?.buysNeznamy, askRatio };
  const pool = poolEstimate(k, data, now);
  const lvs = levelsFor(k);
  const market = pool && (pool.nStav.W >= 2 || (pool.nStav.W >= 1 && pool.nZnacka >= 3));
  // Vlastní prodeje: o kolik dráž (log) jste prodali proti trhu u TÉHOŽ modelu (každý prodej proti odhadu Aukra pro jeho
  // řadu / kalibr) → průměrná „prémie vašeho prodejního kanálu" u značky, s vahou α = vlastní/(vlastní + OWN_PRIOR).
  // Prodaný Prim Televize tak nezvedne odhad obyčejného Primu; bez dat z Aukra rozhodnou jen vaše prodeje.
  const coarse = lvs.length ? lvs[lvs.length - 1].match : () => false;
  const ownAll = sold.filter(c => c.zdroj === 'VLASTNI' && coarse(c));
  let mu = market ? pool!.muStav.W + pool!.beta * pool!.fotoW : NaN, alfa = 0, ownN = 0;
  if (ownAll.length) {
    if (market) {
      const res = ownAll.map(o => {
        const p = poolEstimate({ ...k, rada: o.rada, kalibr: o.kalibr, strojek: 'NEZNAMY' }, data, now);
        return p && p.nStav.W >= 1 ? Math.log(o.cena) - (p.muStav.W + p.beta * p.fotoW) : null;
      }).filter((x): x is number => x != null);
      if (res.length) {
        ownN = res.length; alfa = ownN / (ownN + OWN_PRIOR);
        mu += alfa * res.reduce((a, x) => a + x, 0) / ownN;
      }
    } else if (ownAll.length >= 2) {
      // Bez Aukra: jen vaše prodeje (nejpřesnější úroveň, kde jsou aspoň 2).
      for (const lv of lvs) {
        const own = ownAll.filter(lv.match);
        if (own.length >= 2) {
          const o = priceStats(own, now)!;
          return { nizky: r0(o.p25), stred: r0(o.p50), vysoky: r0(o.p75), pocet: own.length, uroven: lv.uroven, zdroj: `vaše prodeje (${own.length}) · ${lv.nazev}` }; }
      }
    }
  }
  if (market) {
    const ownTxt = ownN ? `vaše prodeje (${ownN}, váha ${Math.round(alfa * 100)} %)` : '';
    const other = pool!.nStav.NZ + pool!.nStav.NF;
    const mktTxt = `prodáno na Aukru (${pool!.nStav.W} funkčních${other ? ` + ${other} bez stavu / nefunkčních, přepočteno` : ''})`;
    const sigma = pool!.sigma;
    return { nizky: r0(Math.exp(mu - Z25 * sigma)), stred: r0(Math.exp(mu)), vysoky: r0(Math.exp(mu + Z25 * sigma)), pocet: pool!.n + ownN,
      uroven: pool!.uroven, zdroj: `${[mktTxt, ownTxt].filter(Boolean).join(' + ')} · ${pool!.nazev}`, sigma };
  }
  for (const lv of lvs) {
    const a = asks.filter(lv.match);
    if (a.length >= ENOUGH_ASKS) {
      const st = priceStats(a, now)!;
      const f = askRatio ?? DEFAULT_ASK_RATIO;
      // Prodá se spíš levnější část nabídek: obvyklá cena = spodní čtvrtina, ne medián.
      const stred = st.p25 * f;
      return { nizky: r0(stred * 0.8), stred: r0(stred), vysoky: r0(st.p50 * f), pocet: a.length, uroven: lv.uroven,
        zdroj: `nabídky Kup teď (${a.length}) × ${f.toFixed(2)} ${askRatio ? '(naučený poměr prodáno/nabízeno)' : '(neprodané ceny, odhad poměru)'} · ${lv.nazev}` };
    }
  }
  return null;
}

/**
 * Odhad konečné ceny zboží (nefunkční / bez stavu podle `k.stav`) ze sdruženého modelu.
 * `buys` = prodané nefunkční kusy; `sold` (volitelně) = funkční a bez stavu → víc dat o modelu. Bez `sold` a
 * `buysNeznamy` se u kusu bez stavu berou `buys` jako prodané kusy bez stavu (starší volání).
 * Vaše nákupní ceny (VLASTNI) se nepočítají: nejsou to konečné ceny aukcí (Prim Sport za 170 Kč proti mediánu Aukra
 * ~1 100 Kč); backtest 2026-12-15 s nimi horší (|log chyba| 0,83 proti 0,81, Brier 0,212 proti 0,208).
 * `comps` = srovnávací kusy značky přepočtené na stav a fotky kandidáta, `sigma` = rozptyl konečné ceny (log).
 * Konečná cena se odhaduje jen když je u značky aspoň BUY_MIN_SAME kus ve stavu kandidáta a BUY_MIN_TOTAL celkem.
 */
export function estimateBuy(k: Candidate, buys: Comp[], now: Date, sold: Comp[] = [], buysNeznamy?: Comp[]): { p50: number; n: number; uroven: number; comps: Comp[]; mu: number; sigma: number } | null {
  const tc: Cond = k.stav === 'NEZNAMY' ? 'NZ' : 'NF';
  const legacyNz = tc === 'NZ' && !sold.length && buysNeznamy === undefined;
  const data: ValuateData = { sold, asks: [], buys: legacyNz ? [] : buys, buysNeznamy: legacyNz ? buys : buysNeznamy, askRatio: null };
  const pool = poolEstimate(k, data, now);
  if (!pool) return null;
  const same = pool.nStav[tc];
  if (!(same >= BUY_MIN_SAME && pool.nZnacka >= BUY_MIN_TOTAL)) return null;
  const mu = pool.muStav[tc] + pool.beta * fotoX(k.fotek);
  const shift = mu - (pool.mu + pool.off[tc]);
  const comps = pool.comps.map(p => ({ ...p.c, cena: Math.exp(p.v - pool.off[p.cond] - pool.beta * fotoX(p.c.fotek) + pool.off[tc] + shift) }));
  return { p50: Math.exp(mu), n: same, uroven: pool.uroven, comps, mu, sigma: pool.sigmaStav[tc] };
}
const BUY_MIN_SAME = 1;
const BUY_MIN_TOTAL = 5;

/** Φ — distribuční funkce normálního rozdělení (Abramowitz–Stegun 7.1.26). */
function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Šance vyhrát aukci příhozem `bid`: P(konečná ≤ bid | konečná ≥ dnešní příhoz), konečná cena log-normálně kolem
 * odhadu s rozptylem z dat. null = bez odhadu konečné ceny.
 */
export function chanceFor(k: Candidate, data: ValuateData, now: Date): ((bid: number) => number) | null {
  const b = estimateBuy(k, data.buys, now, data.sold, data.buysNeznamy);
  if (!b) return null;
  return bid => chanceFromBuy(b, bid, k.format !== 'KUP_TED' ? k.cenaCzk : 0);
}
function chanceFromBuy(b: { mu: number; sigma: number }, bid: number, itemNow: number): number {
  if (!(bid > 0)) return 0;
  const F = (x: number) => (x > 0 ? normCdf((Math.log(x) - b.mu) / (b.sigma * CHANCE_SIGMA_F)) : 0);
  const lo = F(itemNow), tail = 1 - lo;
  if (tail <= 1e-6) return 0;
  return Math.max(0, Math.min(1, (F(bid) - lo) / tail));
}
/**
 * Konečné ceny mají těžší chvosty než log-normální rozdělení: rozptyl pro šanci × 1,15. Backtest 2026-12-15 (mřížka
 * 7 příhozů × 150 aukcí): s 1,0 pásmo 60–75 % vyhrálo 58 %, 0–5 % vyhrálo 20 %; s 1,15 předpověď ≈ skutečnost (±6 b.).
 */
const CHANCE_SIGMA_F = 1.15;

/**
 * (Starý výpočet, valuate ho už nepoužívá — jen pro srovnání.) Empirická šance vyhrát aukci s příhozem `maxBid`: vážený podíl (zdroj × stáří) srovnatelných skončených aukcí
 * s konečnou cenou ≤ maxBid, s CHANCE_PRIOR „prohranými" navíc (málo dat = opatrně). Počítá se jen z kusů,
 * které skončily aspoň na dnešním příhozu (níž už aukce neskončí); bez nich 0.
 */
export function winChance(comps: Comp[], maxBid: number, itemNow: number, now: Date): number {
  const pts = comps.filter(c => c.cena >= itemNow).map(c => ({ v: c.cena, w: W[c.zdroj] * recency(c.kdy, now) }));
  const total = pts.reduce((a, p) => a + p.w, 0);
  if (!(total > 0)) return 0;
  return pts.filter(p => p.v <= maxBid).reduce((a, p) => a + p.w, 0) / (total + CHANCE_PRIOR);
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

export type ValuateData = {
  sold: Comp[]; asks: Comp[]; buys: Comp[]; askRatio: number | null;
  /** Prodané kusy bez uvedeného stavu — konečná cena pro kandidáta, u kterého stav také chybí. */
  buysNeznamy?: Comp[];
};

export function valuate(k: Candidate, data: ValuateData, a: Assume, now: Date): Valuation {
  const auction = k.format !== 'KUP_TED';
  const itemNow = !auction ? (k.cenaKupTedCzk ?? k.cenaCzk) : k.cenaCzk;
  const empty = (verdikt: Verdikt, duvod: string): Valuation => ({
    prodej: null, konecna: r0(itemNow), konecnaZnama: !auction, nakup: r0(landed(k, itemNow)), naklady: 0,
    ziskNizky: null, ziskStredni: null, maxPrihoz: null, sance: null, verdikt, jistota: 0, duvod,
  });
  const neznamy = k.stav === 'NEZNAMY';
  if (k.druh === 'KONVOLUT') return empty('MIMO', 'konvolut více kusů');
  if (k.druh === 'DIL') return empty('MIMO', 'samotný díl, ne celé hodinky');
  if (k.druh === 'NEKOMPLETNI') return empty('MIMO', 'podle názvu chybí podstatný díl');
  if (k.druh === 'DAMSKE' || k.druh === 'DETSKE') return empty('MIMO', k.druh === 'DAMSKE' ? 'dámské hodinky' : 'dětské hodinky');
  if (k.druh === 'KAPESNI') return empty('MIMO', 'kapesní hodinky');
  if (k.druh === 'REPLIKA') return empty('MIMO', 'replika / homage, ne originál');
  // Chybějící díl jasně napsaný v popisu = nekompletní, stejně jako v názvu. Citace, ať jde rozhodnutí ověřit.
  if (k.chybiPopis?.jiste) return empty('MIMO', `podle popisu chybí díl: „${k.chybiPopis.veta}"`);
  if (!k.znacka) return empty('MALO_DAT', 'značka nepoznána');

  // Konečná cena: aukce → max(aktuální příhoz, medián prodaných nefunkčních); Kup teď → cena.
  let konecna = itemNow, konecnaZnama = !auction;
  const buy = auction ? estimateBuy(k, data.buys, now, data.sold, data.buysNeznamy) : null;
  if (buy) { konecna = Math.max(itemNow, buy.p50); konecnaZnama = true; }
  const nakup = landed(k, konecna);

  const prodej = estimateSell(k, data.sold, data.asks, now, data.askRatio, data);
  if (!prodej) return { ...empty('MALO_DAT', 'zatím žádné prodeje ani nabídky srovnatelných kusů'), konecna: r0(konecna), konecnaZnama, nakup: r0(nakup) };

  const fee = a.poplatkyPct / 100, rez = a.rezervaPct / 100;
  const cost = (sell: number) => a.servis + sell * rez + sell * fee;
  const ziskNizky = prodej.nizky - cost(prodej.nizky) - nakup;
  const ziskStredni = prodej.stred - cost(prodej.stred) - nakup;
  // Max. příhoz: nákup až k vám smí být nejvýš tolik, aby při střední prodejní ceně zbyl cílový zisk
  // a při spodní nebyl prodělek — a nikdy nad rozpočet.
  const budget = Math.min(prodej.stred - cost(prodej.stred) - a.cilZisk, prodej.nizky - cost(prodej.nizky), a.limitCzk);
  const maxPrihoz = auction ? maxItemPrice(k, budget) : null;
  const sance = auction && buy ? chanceFromBuy(buy, maxPrihoz!, itemNow) : null;

  // Jistota: úroveň shody × druh dat × jistota modelu × (u aukce známá konečná cena) × popis × počet.
  const base = [0, 90, 80, 70, 55, 40][prodej.uroven];
  const sourceF = prodej.zdroj.startsWith('nabídky') ? (data.askRatio ? 0.75 : 0.6) : 1;
  const modelF = 0.5 + 0.5 * k.jistotaModelu;
  const buyF = auction && !konecnaZnama ? 0.8 : 1;
  const descF = k.zdroj === 'AUKRO' && !k.maPopis ? 0.9 : 1;
  const nF = prodej.pocet >= 8 ? 1 : prodej.pocet >= 4 ? 0.9 : 0.8;
  const missingF = k.chybiPopis ? 0.7 : 1; // jen výčet klíčových slov (jistý nález skončil výš jako MIMO)
  const photoF = k.chybiFoto?.length ? 0.6 : 1;
  const stavF = neznamy ? NEZNAMY_JISTOTA_F : 1;
  const jistota = Math.round(base * sourceF * modelF * buyF * descF * nF * missingF * photoF * stavF);

  // Aukce bez odhadu konečné ceny: zisk při dnešním příhozu by byl klam (aukce za 1 Kč neskončí za 1 Kč).
  // Ukáže se jen max. příhoz a verdikt podle toho, jestli je ještě prostor přihazovat.
  const unknownEnd = auction && !konecnaZnama;
  let verdikt: Verdikt, duvod: string | null = null;
  const kc = (n: number) => `${r0(n).toLocaleString('cs-CZ')} Kč`;
  // Proč nejde přihodit nic: co z obou podmínek nevyjde ani při nákupu za 0 Kč.
  const noRoom = () => (prodej.stred - cost(prodej.stred) - a.cilZisk <= 0
    ? `při obvyklé prodejní ceně ${kc(prodej.stred)} nezbyde po servisu a poplatcích cílový zisk ${kc(a.cilZisk)} ani při nákupu zadarmo`
    : `při spodní prodejní ceně ${kc(prodej.nizky)} by byl po servisu a poplatcích prodělek i při nákupu zadarmo`);
  // Aukce, na kterou jde ještě přihodit (max. příhoz je pod limitem): o verdiktu rozhoduje šance, ne odhad konečné ceny.
  const biddable = auction && maxPrihoz! > itemNow && landed(k, itemNow) <= a.limitCzk;
  if (nakup > a.limitCzk && !biddable) verdikt = 'NAD_LIMIT';
  else if (unknownEnd) {
    // Bez skončených podobných aukcí nejde říct, jestli max. příhoz na výhru stačí → nanejvýš „na hraně".
    verdikt = maxPrihoz! > itemNow ? 'NA_HRANE' : 'NEVYHODNE';
    duvod = `konečná cena aukce neznámá — přihazuj nejvýš do ${kc(maxPrihoz!)}`;
  } else if (auction) {
    const pct = Math.round(sance! * 100);
    if (maxPrihoz! <= itemNow) { verdikt = 'NEVYHODNE'; duvod = maxPrihoz! > 0 ? `příhoz už je nad max. příhozem ${kc(maxPrihoz!)}` : noRoom(); }
    else if (sance! >= MIN_SANCE_VYHODNE) { verdikt = 'VYHODNE'; duvod = `přihoď max ${kc(maxPrihoz!)} — tolik nebo míň stálo ${pct} % podobných aukcí`; }
    else if (sance! >= MIN_SANCE_NA_HRANE) { verdikt = 'NA_HRANE'; duvod = `přihoď max ${kc(maxPrihoz!)} — tolik nebo míň stálo jen ${pct} % podobných aukcí`; }
    else if (pct > 0) { verdikt = 'NEVYHODNE'; duvod = `max. příhoz ${kc(maxPrihoz!)} — tolik nebo míň stálo jen ${pct} % podobných aukcí, výhra je nepravděpodobná`; }
    else { verdikt = 'NEVYHODNE'; duvod = `max. příhoz ${kc(maxPrihoz!)} — žádná z ${buy!.n} podobných aukcí neskončila tak nízko`; }
  }
  else if (ziskStredni >= a.cilZisk && ziskNizky >= 0) verdikt = 'VYHODNE';
  else if (ziskStredni >= 0) verdikt = 'NA_HRANE';
  else verdikt = 'NEVYHODNE';
  // Jen z nabízených (neprodaných) cen nikdy „výhodné" — chybí důkaz, že se to za tu cenu prodá.
  if (verdikt === 'VYHODNE' && prodej.zdroj.startsWith('nabídky')) {
    verdikt = 'NA_HRANE';
    duvod = `odhad jen z nabízených cen, prodeje chybí — ověř${duvod ? `; ${duvod}` : ''}`;
  }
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
  if (neznamy) duvod = `stav neuveden — ověř${duvod ? `; ${duvod}` : ''}`;

  return {
    prodej, konecna: r0(konecna), konecnaZnama, nakup: r0(nakup), naklady: r0(cost(prodej.nizky)),
    ziskNizky: unknownEnd ? null : r0(ziskNizky), ziskStredni: unknownEnd ? null : r0(ziskStredni), maxPrihoz,
    sance: sance == null ? null : Math.round(sance * 100) / 100, verdikt, jistota, duvod,
  };
}

/**
 * Šance na výhru aukce z uloženého důvodu (vlastní sloupec v DB není — text vzniká ve `valuate`, stejná formulace).
 * 0–1, nebo null, když důvod šanci neobsahuje.
 */
export function sanceFromDuvod(duvod: string | null | undefined): number | null {
  if (!duvod) return null;
  if (/žádná z \d+ podobných aukcí/.test(duvod)) return 0;
  const m = /stálo (?:jen )?(\d{1,3}) % podobných aukcí/.exec(duvod);
  return m ? Number(m[1]) / 100 : null;
}

// ── Srovnávací data z řádků DB (čistá funkce: ocenění, navržené značky i backtest) ──

/** Řádek nabídky, ze kterého jde udělat srovnávací kus. */
export type CompRow = {
  stav: string; stav_kod: string; zdroj: string; format: string; prodejce: string | null; nazev: string; strojek: string;
  model_znacka: string | null; model_rada: string | null; model_kalibr: string | null;
  konecna_cena_czk: number | null; uzavreno_kdy: Date | null; naposledy_videno: Date; cena_czk: number; cena_kup_ted: number | null;
  /** Koupeno přes radar → kus už je ve vašich flipech (nákupní cena), z Aukra se podruhé nepočítá. */
  zakazka_id: number | null;
  /** Počet fotek (jen když je načtený detail), jinak null / chybí. */
  fotek?: number | null;
};
/** Váš flip: prodej (Kč, už přepočtený) a nákup (> 0) s daty. */
export type FlipComp = { text: string; prodej: number | null; prodejKdy: Date; nakup: number | null; nakupKdy: Date };
export type Comps = { sold: Comp[]; buys: Comp[]; buysNeznamy: Comp[]; asks: Comp[] };

/** Stejný kus znovu vystavený (nové číslo nabídky) = stejný prodejce + stejný název → jen nejnovější záznam. */
function dedupe<T extends { prodejce: string | null; nazev: string; kdy: Date }>(rows: T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const k = `${r.prodejce ?? '?'}|${fold(r.nazev).replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const cur = best.get(k);
    if (!cur || r.kdy > cur.kdy) best.set(k, r);
  }
  return [...best.values()];
}

const toComp = (m: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; strojek: string; fotek?: number | null }, cena: number, kdy: Date, zdroj: Comp['zdroj']): Comp | null =>
  m.model_znacka && cena > 0 ? { znacka: m.model_znacka, rada: m.model_rada, kalibr: m.model_kalibr, strojek: m.strojek, cena, kdy, zdroj, ...(m.fotek ? { fotek: m.fotek } : {}) } : null;

/**
 * sold = prodej po opravě (prodané funkční z Aukra, prodané bez uvedeného stavu s váhou 0,5, vaše prodané flipy),
 * buys = nákup nefunkčního (prodané nefunkční z Aukra + vaše nákupní ceny), buysNeznamy = konečné ceny kusů bez
 * uvedeného stavu, asks = aktivní nabídky Kup teď funkčních kusů z Aukra. `live` = jen celé náramkové hodinky.
 */
export function compsFromRows(live: CompRow[], flips: FlipComp[]): Comps {
  // Kus koupený přes „Koupil jsem" je týž nákup jako nákupní cena flipu níž → počítá se jednou (vaše skutečná cena).
  const soldRows = dedupe(live.filter(r => r.stav === 'PRODANO' && r.konecna_cena_czk && r.uzavreno_kdy && !r.zakazka_id).map(r => ({ ...r, kdy: r.uzavreno_kdy! })));
  const out: Comps = { sold: [], buys: [], buysNeznamy: [], asks: [] };
  const working = (s: string) => (WORKING_STAV as readonly string[]).includes(s);
  for (const r of soldRows) {
    if (working(r.stav_kod)) { const c = toComp(r, r.konecna_cena_czk!, r.kdy, 'AUKRO'); if (c) out.sold.push(c); }
    else if (r.stav_kod === 'NEFUNKCNI') { const c = toComp(r, r.konecna_cena_czk!, r.kdy, 'AUKRO'); if (c) out.buys.push(c); }
    else if (r.stav_kod === 'NEZNAMY') {
      const c = toComp(r, r.konecna_cena_czk!, r.kdy, 'AUKRO_BEZ_STAVU');
      if (c) { out.sold.push(c); out.buysNeznamy.push({ ...c, zdroj: 'AUKRO' }); }
    }
  }
  const askRows = dedupe(live.filter(r => r.stav === 'AKTIVNI' && r.zdroj === 'AUKRO' && r.format === 'KUP_TED' && working(r.stav_kod)).map(r => ({ ...r, kdy: r.naposledy_videno })));
  for (const r of askRows) { const c = toComp(r, r.cena_kup_ted ?? r.cena_czk, r.kdy, 'NABIDKA'); if (c) out.asks.push(c); }

  // Vlastní záznamy nemají strojek → u úrovně „značka + strojek" se nepočítají, ostatní úrovně ano.
  for (const z of flips) {
    const m = recognize(z.text);
    if (!m.znacka || m.quartz) continue;
    const mm = { model_znacka: m.znacka, model_rada: m.rada, model_kalibr: m.kalibr, strojek: 'NEZNAMY' };
    if (z.prodej) { const c = toComp(mm, z.prodej, z.prodejKdy, 'VLASTNI'); if (c) out.sold.push(c); }
    if (z.nakup && z.nakup > 0) { const c = toComp(mm, z.nakup, z.nakupKdy, 'VLASTNI'); if (c) out.buys.push(c); }
  }
  return out;
}
