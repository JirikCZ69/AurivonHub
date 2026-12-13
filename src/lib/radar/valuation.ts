/**
 * Watch Radar — ocenění kandidátů (čisté funkce, testy v tests/radar.test.ts).
 *
 * Zisk = prodejní cena po opravě × (1 − poplatky) − nákup až k vám − servis − rezerva.
 *
 * Prodejní cena po opravě („sell"), od nejcennějších dat:
 *   1. vaše vlastní prodeje stejného modelu (opravené kusy s protokolem = skutečný prodejní kanál),
 *   2. skutečně prodané funkční kusy z Aukra — konečné ceny (váha 1); prodané kusy bez uvedeného stavu
 *      (časté u starožitností) váha 0,5,
 *   3. nabídkové ceny funkčních kusů „Kup teď" (jen když prodeje chybí; jistota nižší). Když jsou u značky
 *      prodeje i nabídky, radar se naučí poměr „prodáno / nabízeno" a nabídky jím přepočte — nic se nehádá.
 *   Vlastní prodeje se s Aukrem nemíchají jako jednotlivé kusy (stovky aukcí by je přehlasovaly), ale
 *   posunou celé rozpětí z Aukra: medián = geometrický průměr mediánů s váhou α = vlastní/(vlastní + 2)
 *   (1 prodej = 33 %, 2 = 50 %, 6 = 75 %); spodní i horní odhad se posune stejným poměrem — viz sellStats().
 * Konečná cena aukce („buy"): prodané nefunkční kusy z Aukra + vaše nákupy stejného modelu
 *   (u kusu bez uvedeného stavu: prodané kusy bez uvedeného stavu).
 * Shoda modelu od nejpřesnější: řada+kalibr → řada → kalibr → značka+strojek → značka.
 * Statistika: vážené kvantily na logaritmu ceny, novější prodeje váží víc (poločas 180 dní), odlehlé hodnoty pryč.
 * Verdikt: VÝHODNÉ = při obvyklé (střední) prodejní ceně zbyde cílový zisk a ani při spodní nejsi v mínusu.
 * Aukce: max. příhoz + šance = vážený podíl podobných skončených aukcí, které skončily na max. příhozu nebo níž.
 */
import { recognize, type Druh } from '@/lib/radar/model';
import { aukroBuyerFee, fold, WORKING_STAV } from '@/lib/radar/normalize';

export type Comp = {
  znacka: string; rada: string | null; kalibr: string | null; strojek: string;
  cena: number;            // Kč (u prodejů konečná cena zboží bez poštovného)
  kdy: Date;
  /** AUKRO_BEZ_STAVU = prodáno na Aukru, stav neuveden (funkční i nefunkční dohromady). */
  zdroj: 'VLASTNI' | 'AUKRO' | 'AUKRO_BEZ_STAVU' | 'NABIDKA';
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

/** Stačí data? Prodeje: aspoň 2 kusy a váha ≥ 3 (= 1 vlastní prodej + 1 další, nebo 3 z Aukra). Nabídky: aspoň 4. */
const enoughSold = (cs: Comp[]) => cs.length >= 2 && cs.reduce((a, c) => a + W[c.zdroj], 0) >= 3;
const ENOUGH_ASKS = 4;
const BRAND_BUYS_MIN = 5;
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

/** Prodejní cena po opravě pro kandidáta. */
export function estimateSell(k: Candidate, sold: Comp[], asks: Comp[], now: Date, askRatio: number | null): Range | null {
  for (const lv of levelsFor(k)) {
    const s = sold.filter(lv.match);
    if (enoughSold(s)) {
      const st = sellStats(s, now)!;
      const own = st.own, market = s.length - own;
      const bez = s.filter(c => c.zdroj === 'AUKRO_BEZ_STAVU').length;
      const ownTxt = own ? `vaše prodeje (${own}${market ? `, váha ${Math.round(st.alfa * 100)} %` : ''})` : '';
      const mktTxt = market ? `prodáno na Aukru (${market}${bez ? `, z toho ${bez} bez uvedeného stavu` : ''})` : '';
      return { nizky: r0(st.p25), stred: r0(st.p50), vysoky: r0(st.p75), pocet: s.length, uroven: lv.uroven,
        zdroj: `${[ownTxt, mktTxt].filter(Boolean).join(' + ')} · ${lv.nazev}` };
    }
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
 * Odhad konečné ceny zboží nefunkčního kusu z prodaných nefunkčních kusů / vašich nákupů (medián).
 * `comps` = srovnávací kusy té úrovně (pro šanci vyhrát aukci, winChance).
 */
export function estimateBuy(k: Candidate, buys: Comp[], now: Date): { p50: number; n: number; uroven: number; comps: Comp[] } | null {
  for (const lv of levelsFor(k)) {
    const b = buys.filter(lv.match);
    // „Jen značka" je hrubé → až od BRAND_BUYS_MIN kusů (nefunkční Primy se prodávají v úzkém pásmu, to stačí).
    if (lv.uroven === 5 ? b.length >= BRAND_BUYS_MIN : enoughSold(b)) { const st = priceStats(b, now)!; return { p50: st.p50, n: b.length, uroven: lv.uroven, comps: b }; }
  }
  return null;
}

/**
 * Empirická šance vyhrát aukci s příhozem `maxBid`: vážený podíl (zdroj × stáří) srovnatelných skončených aukcí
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
  // Chybějící díl jasně napsaný v popisu = nekompletní, stejně jako v názvu. Citace, ať jde rozhodnutí ověřit.
  if (k.chybiPopis?.jiste) return empty('MIMO', `podle popisu chybí díl: „${k.chybiPopis.veta}"`);
  if (!k.znacka) return empty('MALO_DAT', 'značka nepoznána');

  // Konečná cena: aukce → max(aktuální příhoz, medián prodaných nefunkčních); Kup teď → cena.
  let konecna = itemNow, konecnaZnama = !auction;
  const buy = auction ? estimateBuy(k, neznamy ? (data.buysNeznamy ?? []) : data.buys, now) : null;
  if (buy) { konecna = Math.max(itemNow, buy.p50); konecnaZnama = true; }
  const nakup = landed(k, konecna);

  const prodej = estimateSell(k, data.sold, data.asks, now, data.askRatio);
  if (!prodej) return { ...empty('MALO_DAT', 'zatím žádné prodeje ani nabídky srovnatelných kusů'), konecna: r0(konecna), konecnaZnama, nakup: r0(nakup) };

  const fee = a.poplatkyPct / 100, rez = a.rezervaPct / 100;
  const cost = (sell: number) => a.servis + sell * rez + sell * fee;
  const ziskNizky = prodej.nizky - cost(prodej.nizky) - nakup;
  const ziskStredni = prodej.stred - cost(prodej.stred) - nakup;
  // Max. příhoz: nákup až k vám smí být nejvýš tolik, aby při střední prodejní ceně zbyl cílový zisk
  // a při spodní nebyl prodělek — a nikdy nad rozpočet.
  const budget = Math.min(prodej.stred - cost(prodej.stred) - a.cilZisk, prodej.nizky - cost(prodej.nizky), a.limitCzk);
  const maxPrihoz = auction ? maxItemPrice(k, budget) : null;
  const sance = auction && buy ? winChance(buy.comps, maxPrihoz!, itemNow, now) : null;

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
    else if (sance! > 0) { verdikt = 'NA_HRANE'; duvod = `přihoď max ${kc(maxPrihoz!)} — tolik nebo míň stálo jen ${pct} % podobných aukcí`; }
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

const toComp = (m: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; strojek: string }, cena: number, kdy: Date, zdroj: Comp['zdroj']): Comp | null =>
  m.model_znacka && cena > 0 ? { znacka: m.model_znacka, rada: m.model_rada, kalibr: m.model_kalibr, strojek: m.strojek, cena, kdy, zdroj } : null;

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
