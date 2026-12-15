/**
 * Watch Radar — backtest ocenění na skončených aukcích (jen čtení z DB, nic nezapisuje).
 *
 *   npx tsx scripts/radar-backtest.ts                 # aktuální kód (src/lib/radar)
 *   npx tsx scripts/radar-backtest.ts --impl <složka> # jiná verze model.ts / valuation.ts (např. kopie z gitu)
 *   npx tsx scripts/radar-backtest.ts --json          # strojově čitelný výstup
 *   npx tsx scripts/radar-backtest.ts --list [all]    # jednotlivé aukce (doporučené a vyhrané / všechny) s důvodem
 *   npx tsx scripts/radar-backtest.ts --zive          # navíc dnešní aktivní kandidáti (co radar ukáže po přepočtu)
 *   … --cil 500 --servis 600                          # „co kdyby" s jinými předpoklady (Nastavení se nemění)
 *
 * Pro každou prodanou aukci kandidáta (nefunkční / stav neuveden, celé náramkové hodinky) se ocenění spočítá
 * tak, jak by vypadalo před koncem aukce: jen ze srovnávacích kusů, které skončily DŘÍV (časově poctivě),
 * s vlastními flipy prodanými / koupenými dřív a s příhozem 1 Kč (průběh příhozů radar neukládá).
 * Pak se porovná s tím, jak aukce opravdu skončila:
 *  - kolik kusů radar označil VÝHODNÉ / NA HRANĚ,
 *  - kolik by se vyhrálo příhozem „max. příhoz" (konečná cena ≤ max. příhoz),
 *  - zisk při výhře = střední prodej − servis − rezerva − poplatky − nákup až k vám za skutečnou konečnou cenu,
 *  - kalibrace šance vyhrát (předpověď vs. skutečnost po pásmech) — jen kód, který šanci počítá.
 *  - kalibrace šance vyhrát (předpověď vs. skutečnost po pásmech) při max. příhozu a na mřížce 7 hypotetických
 *    příhozů (násobky odhadu konečné ceny → ~1 000 bodů) + Brier skóre,
 *  - odhad konečné ceny: medián |chyby| v %, průměrná |log chyba|, zkreslení; jistota vs. |chyba| (Spearman),
 *  - prodejní odhad TRHU (bez vašich flipů) na skončených FUNKČNÍCH aukcích: pokrytí p25–p75 (ideál 50 %), zkreslení,
 *  - kolik aukcí by bylo zpětně ziskových (při skutečné konečné ceně) a kolik z nich by radar vyhrál.
 *   --items (JSON jednotlivých aukcí), --list-prodej [značka] (jednotlivé prodejní odhady).
 * Kontrola fotek AI se nepoužije (u starých aukcí chybí) a předpoklady se berou z Nastavení (jen čtení).
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import type * as ModelMod from '@/lib/radar/model';
import type * as ValMod from '@/lib/radar/valuation';
import type { Assume, Candidate, Comp, CompRow, FlipComp, Valuation } from '@/lib/radar/valuation';

type Impl = {
  model: typeof ModelMod;
  val: typeof ValMod;
  candStav: readonly string[];
  /** Stav z Aukra přepočtený z uloženého parametru + textu (jako valuate.ts); starší verze ho nemají. */
  relabel: ((stavZbozi: string | null, title: string, description?: string | null) => string) | null;
  name: string;
};

// better-sqlite3 nemá v projektu typy → jen to, co skript potřebuje (otevírá se pouze ke čtení).
type Db = { prepare(sql: string): { all(): unknown[] }; close(): void };
const Database = createRequire(__filename)('better-sqlite3') as new (file: string, o: { readonly: boolean; fileMustExist: boolean }) => Db;
const ROOT = path.resolve(__dirname, '..');
const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };

async function loadImpl(): Promise<Impl> {
  const dir = arg('--impl');
  const base = dir ? path.resolve(dir) : path.join(ROOT, 'src', 'lib', 'radar');
  const imp = (f: string) => import(pathToFileURL(path.join(base, f)).href);
  const [model, val, norm] = await Promise.all([imp('model.ts'), imp('valuation.ts'), imp('normalize.ts')]);
  return { model, val, candStav: norm.CANDIDATE_STAV ?? ['NEFUNKCNI'], relabel: norm.aukroConditionStored ?? null, name: dir ? path.basename(base) : 'aktuální kód' };
}

type Row = CompRow & {
  id: number; popis: string | null; znacka_zdroj: string | null; postovne: number | null; mena: string; kurz_czk: number | null;
  detail_kdy: Date | null; prvni_videno: Date; druh: string; quartz: boolean; jistota: number;
};

const ms = (x: number | null) => (x == null ? null : new Date(x));
const fotky = (j: string | null) => { try { const a = JSON.parse(j ?? '[]'); return Array.isArray(a) && a.length ? a.length : null; } catch { return null; } };

function readDb() {
  const db = new Database(path.join(ROOT, 'prisma', 'dev.db'), { readonly: true, fileMustExist: true });
  const raw = db.prepare(`select id, stav, stav_kod, stav_zbozi, zdroj, format, prodejce, nazev, popis, strojek, znacka_zdroj, konecna_cena_czk, uzavreno_kdy,
    naposledy_videno, prvni_videno, fotky_json, cena_czk, cena_kup_ted, postovne, mena, kurz_czk, detail_kdy, zakazka_id from RadarNabidka`).all() as Record<string, never>[];
  const flips = db.prepare(`select znacka, model, kalibr, stav, nakupni_cena, prodano_za, prodano_mena, prodano_kurz, prodano_kdy, prijato_kdy
    from Zakazka where typ_zakazky = 'Flip'`).all() as Record<string, never>[];
  const set = new Map((db.prepare(`select klic, hodnota from Nastaveni`).all() as { klic: string; hodnota: string }[]).map(r => [r.klic, r.hodnota]));
  db.close();
  let pred: Partial<Assume> = {};
  try { pred = JSON.parse(set.get('trh_predpoklady') ?? '{}'); } catch { /* výchozí */ }
  const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
  const assume: Assume = {
    servis: num(arg('--servis') ?? pred.servis, 800), poplatkyPct: num(pred.poplatkyPct, 12), cilZisk: num(arg('--cil') ?? pred.cilZisk, 1000),
    rezervaPct: num(set.get('radar_rezerva_pct'), 10), limitCzk: num(set.get('radar_limit_czk'), 3000),
  };
  const sold = (s: string) => /^prodan/i.test(s.normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const flipComps: FlipComp[] = flips.map((z: Record<string, never>) => {
    const za = z.prodano_za as number | null, mena = z.prodano_mena as string | null, kurz = z.prodano_kurz as number | null;
    const sale = za && (mena !== 'EUR' || kurz) ? za * (mena === 'EUR' ? kurz! : 1) : null;
    const prijato = new Date(z.prijato_kdy as number);
    return {
      text: `${z.znacka} ${z.model ?? ''} ${z.kalibr ?? ''}`, prodej: sold(String(z.stav)) ? sale : null,
      prodejKdy: ms(z.prodano_kdy) ?? prijato, nakup: z.nakupni_cena as number | null, nakupKdy: prijato,
    };
  });
  return { raw, flipComps, assume };
}

function prepare(impl: Impl, raw: Record<string, never>[]): Row[] {
  return raw.map(r => {
    const m = impl.model.recognize(r.nazev, r.popis, r.znacka_zdroj);
    const stav_kod = impl.relabel && r.zdroj === 'AUKRO' ? impl.relabel(r.stav_zbozi, r.nazev, r.popis) : r.stav_kod;
    return {
      ...(r as object), stav_kod, fotek: r.detail_kdy ? fotky(r.fotky_json) : null,
      uzavreno_kdy: ms(r.uzavreno_kdy), naposledy_videno: new Date(r.naposledy_videno), prvni_videno: new Date(r.prvni_videno), detail_kdy: ms(r.detail_kdy),
      model_znacka: m.znacka, model_rada: m.rada, model_kalibr: m.kalibr, druh: m.druh, quartz: m.quartz, jistota: m.jistota,
    } as Row;
  }).filter(r => !(r.quartz && r.strojek === 'NEZNAMY'));
}

/** Původní sestavení srovnání (před 2026-12-12): jen funkční = prodej, nefunkční = nákup, bez kusů bez stavu. */
function legacyComps(live: CompRow[], flips: FlipComp[], model: typeof ModelMod) {
  const working = ['POUZITE', 'OPRAVENE', 'ZANOVNI'];
  const key = (r: { prodejce: string | null; nazev: string }) => `${r.prodejce ?? '?'}|${r.nazev.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
  const dedupe = <T extends CompRow & { kdy: Date }>(rows: T[]) => { const b = new Map<string, T>(); for (const r of rows) { const c = b.get(key(r)); if (!c || r.kdy > c.kdy) b.set(key(r), r); } return [...b.values()]; };
  const mk = (r: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; strojek: string }, cena: number, kdy: Date, zdroj: Comp['zdroj']): Comp | null =>
    r.model_znacka && cena > 0 ? { znacka: r.model_znacka, rada: r.model_rada, kalibr: r.model_kalibr, strojek: r.strojek, cena, kdy, zdroj } : null;
  const sold: Comp[] = [], buys: Comp[] = [], asks: Comp[] = [];
  for (const r of dedupe(live.filter(r => r.stav === 'PRODANO' && r.konecna_cena_czk && r.uzavreno_kdy && !r.zakazka_id).map(r => ({ ...r, kdy: r.uzavreno_kdy! })))) {
    const c = mk(r, r.konecna_cena_czk!, r.kdy, 'AUKRO'); if (!c) continue;
    if (working.includes(r.stav_kod)) sold.push(c); else if (r.stav_kod === 'NEFUNKCNI') buys.push(c);
  }
  for (const r of dedupe(live.filter(r => r.stav === 'AKTIVNI' && r.zdroj === 'AUKRO' && r.format === 'KUP_TED' && working.includes(r.stav_kod)).map(r => ({ ...r, kdy: r.naposledy_videno })))) {
    const c = mk(r, r.cena_kup_ted ?? r.cena_czk, r.kdy, 'NABIDKA'); if (c) asks.push(c);
  }
  for (const z of flips) {
    const m = model.recognize(z.text); if (!m.znacka || m.quartz) continue;
    const mm = { model_znacka: m.znacka, model_rada: m.rada, model_kalibr: m.kalibr, strojek: 'NEZNAMY' };
    if (z.prodej) { const c = mk(mm, z.prodej, z.prodejKdy, 'VLASTNI'); if (c) sold.push(c); }
    if (z.nakup && z.nakup > 0) { const c = mk(mm, z.nakup, z.nakupKdy, 'VLASTNI'); if (c) buys.push(c); }
  }
  return { sold, buys, buysNeznamy: [] as Comp[], asks };
}

type Result = {
  id: number; stav: string; nazev: string; final: number; v: Valuation; won: boolean; profitIfWon: number | null;
  /** Šance vyhrát při několika hypotetických příhozech (násobky odhadu konečné ceny) → víc bodů pro kalibraci. */
  grid: { p: number; won: boolean }[];
  buy?: { sigma: number | null; n: number; uroven: number } | null;
};
type SellResult = { id: number; znacka: string; final: number; r: NonNullable<ReturnType<typeof ValMod.estimateSell>> };
const GRID = [0.4, 0.6, 0.8, 1, 1.25, 1.6, 2.5];

/** Šance vyhrát s příhozem `bid` — nový kód (chanceFor), jinak starý výpočet (estimateBuy + winChance). */
function chanceFn(impl: Impl, k: Candidate, data: ValMod.ValuateData, now: Date): ((bid: number) => number) | null {
  const v = impl.val as typeof ValMod & { chanceFor?: (k: Candidate, d: ValMod.ValuateData, now: Date) => ((bid: number) => number) | null };
  if (v.chanceFor) return v.chanceFor(k, data, now);
  const b = impl.val.estimateBuy(k, k.stav === 'NEZNAMY' ? (data.buysNeznamy ?? []) : data.buys, now);
  return b ? (bid: number) => impl.val.winChance(b.comps, bid, k.cenaCzk, now) : null;
}

/** Stav trhu těsně před T: skončené dřív + nabídky Kup teď, které tehdy visely; flipy prodané / koupené dřív. */
function snapshot(impl: Impl, live: Row[], flips: FlipComp[], selfId: number, T: Date) {
  const snap: CompRow[] = [];
  for (const r of live) {
    if (r.id === selfId) continue;
    if (r.stav === 'PRODANO' && r.uzavreno_kdy && r.uzavreno_kdy < T) snap.push(r);
    else if (r.format === 'KUP_TED' && r.prvni_videno < T && (r.stav === 'AKTIVNI' || (r.uzavreno_kdy ?? r.naposledy_videno) > T)) snap.push({ ...r, stav: 'AKTIVNI', naposledy_videno: T });
  }
  const fl = flips.filter(f => f.prodejKdy < T || f.nakupKdy < T).map(f => ({ ...f, prodej: f.prodejKdy < T ? f.prodej : null, nakup: f.nakupKdy < T ? f.nakup : null }));
  return impl.val.compsFromRows ? impl.val.compsFromRows(snap, fl) : legacyComps(snap, fl, impl.model);
}

function toCandidate(impl: Impl, t: Row): Candidate {
  const kurz = t.mena === 'CZK' ? 1 : (t.kurz_czk ?? 0);
  return {
    znacka: t.model_znacka, rada: t.model_rada, kalibr: t.model_kalibr, strojek: t.strojek, druh: t.druh as Candidate['druh'],
    jistotaModelu: t.jistota, zdroj: t.zdroj as Candidate['zdroj'], format: t.format,
    cenaCzk: 1, cenaKupTedCzk: null, postovneCzk: t.postovne != null ? t.postovne * kurz : null, dovozDph: false, poplatekKupujici: null, kurz: t.kurz_czk,
    maPopis: !!t.detail_kdy, chybiPopis: impl.model.missingFromDescription(t.popis), chybiFoto: [],
    stav: t.stav_kod === 'NEZNAMY' ? 'NEZNAMY' : 'NEFUNKCNI', fotek: t.fotek ?? null,
  };
}

/** Prodejní odhad na skončených FUNKČNÍCH aukcích: odhad z dřívějších dat vs. skutečná konečná cena. */
function runSell(impl: Impl, raw: Record<string, never>[], flips: FlipComp[]) {
  const rows = prepare(impl, raw);
  const live = rows.filter(r => r.druh === 'HODINKY');
  const working = ['POUZITE', 'OPRAVENE', 'ZANOVNI'];
  const out: SellResult[] = [];
  for (const t of live.filter(r => r.stav === 'PRODANO' && (r.konecna_cena_czk ?? 0) > 0 && r.uzavreno_kdy && working.includes(r.stav_kod) && r.model_znacka && !r.zakazka_id)) {
    const T = t.uzavreno_kdy!;
    const comps = snapshot(impl, live, flips, t.id, T);
    const k = toCandidate(impl, t);
    const askRatio = impl.val.learnAskRatio(comps.sold.filter(c => c.zdroj === 'AUKRO'), comps.asks, k.znacka!, T);
    const r = impl.val.estimateSell(k, comps.sold, comps.asks, T, askRatio);
    if (r) out.push({ id: t.id, znacka: k.znacka!, final: t.konecna_cena_czk!, r });
  }
  return out;
}

function sellSummary(res: SellResult[]) {
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  const grp = (rs: SellResult[]) => rs.length ? {
    n: rs.length,
    'v p25–p75 %': Math.round(rs.filter(r => r.final >= r.r.nizky && r.final <= r.r.vysoky).length / rs.length * 100),
    'pod p25 %': Math.round(rs.filter(r => r.final < r.r.nizky).length / rs.length * 100),
    'nad p75 %': Math.round(rs.filter(r => r.final > r.r.vysoky).length / rs.length * 100),
    'medián chyby %': Math.round(med(rs.map(r => Math.abs(r.r.stred / r.final - 1))) * 100),
    'zkreslení (medián odhad/skut.)': Math.round(med(rs.map(r => r.r.stred / r.final)) * 100) / 100,
  } : { n: 0 };
  const lv: Record<string, unknown> = { vše: grp(res) };
  for (const u of [1, 2, 3, 4, 5]) lv[`úroveň ${u}`] = grp(res.filter(r => r.r.uroven === u));
  lv['z nabídek'] = grp(res.filter(r => r.r.zdroj.startsWith('nabídky')));
  const brands = Object.entries(res.reduce<Record<string, number>>((m, r) => { m[r.znacka] = (m[r.znacka] ?? 0) + 1; return m; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 6);
  for (const [b] of brands) lv[b] = grp(res.filter(r => r.znacka === b));
  return lv;
}

function run(impl: Impl, raw: Record<string, never>[], flips: FlipComp[], a: Assume) {
  const rows = prepare(impl, raw);
  const live = rows.filter(r => r.druh === 'HODINKY');
  const targets = live.filter(r => r.stav === 'PRODANO' && r.format !== 'KUP_TED' && (r.konecna_cena_czk ?? 0) > 0 && r.uzavreno_kdy && impl.candStav.includes(r.stav_kod));
  const out: Result[] = [];
  for (const t of targets) {
    const T = t.uzavreno_kdy!;
    const comps = snapshot(impl, live, flips, t.id, T);
    const k = toCandidate(impl, t);
    const askRatio = k.znacka ? impl.val.learnAskRatio(comps.sold.filter(c => c.zdroj === 'AUKRO'), comps.asks, k.znacka, T) : null;
    const data = { ...comps, askRatio };
    const v = impl.val.valuate(k, data, a, T);
    const final = t.konecna_cena_czk!;
    const won = v.maxPrihoz != null && v.maxPrihoz >= final;
    const cost = (s: number) => a.servis + s * (a.poplatkyPct + a.rezervaPct) / 100;
    const profitIfWon = v.prodej ? v.prodej.stred - cost(v.prodej.stred) - impl.val.landed(k, final) : null;
    const ch = v.konecnaZnama && k.znacka && !['MIMO'].includes(v.verdikt) ? chanceFn(impl, k, data, T) : null;
    const grid = ch ? GRID.map(m => { const bid = Math.round(v.konecna * m); return { p: ch(bid), won: bid >= final }; }) : [];
    const bi = process.argv.includes('--items') ? (impl.val.estimateBuy as (...a: unknown[]) => { sigma?: number; n: number; uroven: number } | null)(k, data.buys, T, data.sold, data.buysNeznamy) : null;
    out.push({ id: t.id, stav: t.stav_kod, nazev: t.nazev, final, v, won, profitIfWon, grid, buy: bi ? { sigma: bi.sigma ?? null, n: bi.n, uroven: bi.uroven } : null });
  }
  return out;
}

/** Dnešní aktivní kandidáti oceněni ze všech dnešních dat (jako radarValuate, bez kontroly fotek). */
function runLive(impl: Impl, raw: Record<string, never>[], flips: FlipComp[], a: Assume, now: Date) {
  const rows = prepare(impl, raw);
  const live = rows.filter(r => r.druh === 'HODINKY');
  const comps = impl.val.compsFromRows ? impl.val.compsFromRows(live, flips) : legacyComps(live, flips, impl.model);
  const ratios = new Map<string, number | null>();
  const counts: Record<string, Record<string, number>> = {};
  for (const r of rows.filter(x => x.stav === 'AKTIVNI' && impl.candStav.includes(x.stav_kod))) {
    const kurz = r.mena === 'CZK' ? 1 : (r.kurz_czk ?? 0);
    if (r.model_znacka && !ratios.has(r.model_znacka)) ratios.set(r.model_znacka, impl.val.learnAskRatio(comps.sold.filter(c => c.zdroj === 'AUKRO'), comps.asks, r.model_znacka, now));
    const v = impl.val.valuate({
      znacka: r.model_znacka, rada: r.model_rada, kalibr: r.model_kalibr, strojek: r.strojek, druh: r.druh as Candidate['druh'],
      jistotaModelu: r.jistota, zdroj: r.zdroj as Candidate['zdroj'], format: r.format, cenaCzk: r.cena_czk,
      cenaKupTedCzk: r.cena_kup_ted != null ? r.cena_kup_ted * kurz : null, postovneCzk: r.postovne != null ? r.postovne * kurz : null,
      dovozDph: false, poplatekKupujici: null, kurz: r.kurz_czk, maPopis: !!r.detail_kdy, chybiPopis: impl.model.missingFromDescription(r.popis), chybiFoto: [],
      stav: r.stav_kod === 'NEZNAMY' ? 'NEZNAMY' : 'NEFUNKCNI', fotek: r.fotek ?? null,
    }, { ...comps, askRatio: r.model_znacka ? ratios.get(r.model_znacka)! : null }, a, now);
    if (process.argv.includes('--list') && (v.verdikt === 'VYHODNE' || v.verdikt === 'NA_HRANE')) {
      console.log(`ŽIVĚ ${v.verdikt.padEnd(9)} ${r.stav_kod.slice(0, 4)} ${r.format.padEnd(8)} cena ${Math.round(r.cena_czk)} max ${v.maxPrihoz ?? '—'} šance ${v.sance ?? '—'} zisk ${v.ziskNizky ?? '—'}/${v.ziskStredni ?? '—'} j ${v.jistota} | ${r.nazev.slice(0, 60)} | ${v.duvod ?? ''}`);
    }
    const key = `${r.stav_kod} ${r.format === 'KUP_TED' ? 'Kup teď' : 'aukce'}`;
    counts[key] ??= {};
    counts[key][v.verdikt] = (counts[key][v.verdikt] ?? 0) + 1;
  }
  return counts;
}

function summarize(res: Result[], cil: number) {
  const by = (f: (r: Result) => boolean) => res.filter(f);
  const grp = (rs: Result[]) => {
    const won = rs.filter(r => r.won);
    const prof = won.map(r => r.profitIfWon ?? 0);
    return { n: rs.length, won: won.length, ziskPriVyhre: prof.length ? Math.round(prof.reduce((x, y) => x + y, 0) / prof.length) : null, ziskCelkem: Math.round(prof.reduce((x, y) => x + y, 0)), ztratovych: prof.filter(p => p < 0).length };
  };
  const verdikty: Record<string, number> = {};
  for (const r of res) verdikty[r.v.verdikt] = (verdikty[r.v.verdikt] ?? 0) + 1;
  const withChance = res.filter(r => r.v.sance != null && r.v.maxPrihoz != null && r.v.maxPrihoz > 1);
  const bins = [[0, 0.1], [0.1, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 1.01]].map(([lo, hi]) => {
    const b = withChance.filter(r => r.v.sance! >= lo && r.v.sance! < hi);
    return { pasmo: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))} %`, n: b.length,
      predpoved: b.length ? Math.round(b.reduce((x, r) => x + r.v.sance!, 0) / b.length * 100) : null,
      skutecnost: b.length ? Math.round(b.filter(r => r.won).length / b.length * 100) : null };
  });
  const errs = res.filter(r => r.v.konecnaZnama).map(r => Math.abs(r.v.konecna - r.final) / r.final * 100).sort((x, y) => x - y);
  const known = res.filter(r => r.v.konecnaZnama);
  const logErr = known.map(r => Math.log(r.v.konecna / r.final));
  const medOf = (xs: number[]) => { const s = [...xs].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  // Kalibrace šance na mřížce příhozů (násobky odhadu konečné ceny) — mnohem víc bodů než jen max. příhoz.
  const gp = res.flatMap(r => r.grid);
  const gbins = [[0, 0.05], [0.05, 0.15], [0.15, 0.3], [0.3, 0.45], [0.45, 0.6], [0.6, 0.75], [0.75, 1.01]].map(([lo, hi]) => {
    const b = gp.filter(x => x.p >= lo && x.p < hi);
    return { pasmo: `${Math.round(lo * 100)}–${Math.min(100, Math.round(hi * 100))} %`, n: b.length,
      predpoved: b.length ? Math.round(b.reduce((x, y) => x + y.p, 0) / b.length * 100) : null,
      skutecnost: b.length ? Math.round(b.filter(x => x.won).length / b.length * 100) : null };
  });
  // Brier skóre mřížky (nižší = lepší) a jistota vs. chyba odhadu konečné ceny (Spearman; dobrá jistota → záporná).
  const brier = gp.length ? Math.round(gp.reduce((x, y) => x + (y.p - (y.won ? 1 : 0)) ** 2, 0) / gp.length * 1000) / 1000 : null;
  const rank = (xs: number[]) => { const o = xs.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Array(xs.length); o.forEach(([, i], j) => { r[i] = j; }); return r as number[]; };
  const spear = (xs: number[], ys: number[]) => { if (xs.length < 5) return null; const a = rank(xs), b = rank(ys), n = xs.length, ma = (n - 1) / 2; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - ma); da += (a[i] - ma) ** 2; db += (b[i] - ma) ** 2; } return Math.round(num / Math.sqrt(da * db) * 100) / 100; };
  const withJ = known.filter(r => r.v.prodej);
  const jistotaVsChyba = spear(withJ.map(r => r.v.jistota), withJ.map(r => Math.abs(Math.log(r.v.konecna / r.final))));
  return {
    aukci: res.length, verdikty,
    vyhodne: grp(by(r => r.v.verdikt === 'VYHODNE')),
    naHrane: grp(by(r => r.v.verdikt === 'NA_HRANE')),
    doporucene: grp(by(r => r.v.verdikt === 'VYHODNE' || r.v.verdikt === 'NA_HRANE')),
    vseSMaxPrihozem: grp(by(r => (r.v.maxPrihoz ?? 0) > 1)),
    // Zpětně „ziskové" = při skutečné konečné ceně by zbyl cílový zisk (podle odhadu prodeje): kolik jich radar vyhrál.
    ziskoveZpetne: { n: res.filter(r => (r.profitIfWon ?? -1e9) >= cil).length, vyhrano: res.filter(r => r.won && (r.profitIfWon ?? -1e9) >= cil).length },
    medianChybaKonecnePct: errs.length ? Math.round(errs[Math.floor(errs.length / 2)]) : null,
    kalibrace: withChance.length ? bins : null,
    konecnaLog: known.length ? { n: known.length, mae: Math.round(logErr.reduce((x, y) => x + Math.abs(y), 0) / known.length * 100) / 100, zkresleni: Math.round(Math.exp(medOf(logErr)) * 100) / 100 } : null,
    kalibraceMrizka: gp.length ? gbins : null, brier, jistotaVsChyba,
  };
}

async function main() {
  const impl = await loadImpl();
  const { raw, flipComps, assume } = readDb();
  const res = run(impl, raw, flipComps, assume);
  const all = summarize(res, assume.cilZisk);
  const parts = Object.fromEntries([...new Set(res.map(r => r.stav))].map(s => [s, summarize(res.filter(r => r.stav === s), assume.cilZisk)]));
  if (process.argv.includes('--items')) {
    // Jednotlivé aukce jako JSON (pro analýzu mimo skript): odhad konečné ceny, skutečnost, verdikt.
    console.log(JSON.stringify(res.map(r => ({ id: r.id, stav: r.stav, final: r.final, konecna: r.v.konecnaZnama ? r.v.konecna : null, jistota: r.v.jistota,
      verdikt: r.v.verdikt, max: r.v.maxPrihoz, sance: r.v.sance, prodej: r.v.prodej?.stred ?? null, uroven: r.v.prodej?.uroven ?? null, buy: r.buy ?? null }))));
    return;
  }
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ impl: impl.name, predpoklady: assume, vse: all, podleStavu: parts, prodej: sellSummary(runSell(impl, raw, [])), prodejSFlipy: sellSummary(runSell(impl, raw, flipComps)) }, null, 1)); return; }
  console.log(`Backtest radaru — ${impl.name}; předpoklady ${JSON.stringify(assume)}`);
  for (const [name, s] of [['vše', all], ...Object.entries(parts)] as [string, ReturnType<typeof summarize>][]) {
    console.log(`\n== ${name}: ${s.aukci} aukcí · verdikty ${JSON.stringify(s.verdikty)} · medián chyby odhadu konečné ceny ${s.medianChybaKonecnePct ?? '—'} %`);
    console.table({ VYHODNE: s.vyhodne, NA_HRANE: s.naHrane, doporucene: s.doporucene, 'vše s max. příhozem': s.vseSMaxPrihozem });
    if (s.kalibrace) console.table(s.kalibrace);
    if (s.konecnaLog) console.log(`odhad konečné ceny: n ${s.konecnaLog.n}, průměrná |log chyba| ${s.konecnaLog.mae}, zkreslení (medián odhad/skut.) ${s.konecnaLog.zkresleni}; jistota vs. |chyba| (Spearman) ${s.jistotaVsChyba ?? '—'}`);
    if (s.kalibraceMrizka) { console.log(`kalibrace šance na mřížce příhozů ${GRID.join('/')} × odhad konečné ceny — Brier ${s.brier}`); console.table(s.kalibraceMrizka); }
  }
  // Měří se odhad TRHU (bez vašich flipů): vlastní prodeje odhad záměrně posunou k vašemu prodejnímu kanálu,
  // který se s konečnými cenami Aukra porovnat nedá.
  const sellRes = runSell(impl, raw, []);
  const sell = sellSummary(sellRes);
  if (process.argv.includes('--list-prodej')) {
    const b = arg('--list-prodej');
    for (const r of sellRes.filter(x => !b || b.startsWith('--') || x.znacka === b)) console.log(`PRODEJ ${r.id} ${r.znacka.padEnd(10)} skut ${String(Math.round(r.final)).padStart(6)} odhad ${r.r.nizky}/${r.r.stred}/${r.r.vysoky} ú${r.r.uroven} | ${r.r.zdroj}`);
  }
  console.log('\n== Prodejní odhad trhu (bez vašich flipů) na skončených funkčních aukcích (časově poctivě; ideál: 50 % v p25–p75, 25 % pod, 25 % nad)');
  console.table(sell);
  if (process.argv.includes('--zive')) {
    console.log('\n== Dnešní aktivní kandidáti (verdikty po přepočtu, bez kontroly fotek AI)');
    console.table(runLive(impl, raw, flipComps, assume, new Date()));
  }
  if (process.argv.includes('--list')) {
    // --list = doporučené a vyhrané, --list all = všechny aukce (s důvodem verdiktu).
    const everything = arg('--list') === 'all';
    for (const r of res.filter(x => everything || x.v.verdikt === 'VYHODNE' || x.v.verdikt === 'NA_HRANE' || x.won).sort((x, y) => x.v.verdikt.localeCompare(y.v.verdikt))) {
      console.log(`${r.v.verdikt.padEnd(9)} ${r.stav.slice(0, 4)} max ${String(r.v.maxPrihoz).padStart(5)} final ${String(Math.round(r.final)).padStart(5)} ${r.won ? 'WON ' : '    '} šance ${r.v.sance ?? '—'} prodej ${r.v.prodej ? `${r.v.prodej.nizky}/${r.v.prodej.stred}` : '—'} zisk ${r.profitIfWon != null ? Math.round(r.profitIfWon) : '—'} | ${r.nazev.slice(0, 60)} | ${r.v.prodej?.zdroj ?? ''} | ${r.v.duvod ?? ''}`);
    }
  }
}

main().catch(e => { console.error(e); process.exit(1); });
