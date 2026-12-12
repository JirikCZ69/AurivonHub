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
  return { model, val, candStav: norm.CANDIDATE_STAV ?? ['NEFUNKCNI'], name: dir ? path.basename(base) : 'aktuální kód' };
}

type Row = CompRow & {
  id: number; popis: string | null; znacka_zdroj: string | null; postovne: number | null; mena: string; kurz_czk: number | null;
  detail_kdy: Date | null; prvni_videno: Date; druh: string; quartz: boolean; jistota: number;
};

const ms = (x: number | null) => (x == null ? null : new Date(x));

function readDb() {
  const db = new Database(path.join(ROOT, 'prisma', 'dev.db'), { readonly: true, fileMustExist: true });
  const raw = db.prepare(`select id, stav, stav_kod, zdroj, format, prodejce, nazev, popis, strojek, znacka_zdroj, konecna_cena_czk, uzavreno_kdy,
    naposledy_videno, prvni_videno, cena_czk, cena_kup_ted, postovne, mena, kurz_czk, detail_kdy, zakazka_id from RadarNabidka`).all() as Record<string, never>[];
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
    return {
      ...(r as object),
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

type Result = { id: number; stav: string; nazev: string; final: number; v: Valuation; won: boolean; profitIfWon: number | null };

function run(impl: Impl, raw: Record<string, never>[], flips: FlipComp[], a: Assume) {
  const rows = prepare(impl, raw);
  const live = rows.filter(r => r.druh === 'HODINKY');
  const targets = live.filter(r => r.stav === 'PRODANO' && r.format !== 'KUP_TED' && (r.konecna_cena_czk ?? 0) > 0 && r.uzavreno_kdy && impl.candStav.includes(r.stav_kod));
  const out: Result[] = [];
  for (const t of targets) {
    const T = t.uzavreno_kdy!;
    // Stav trhu těsně před koncem aukce: skončené dřív + nabídky Kup teď, které tehdy visely.
    const snap: CompRow[] = [];
    for (const r of live) {
      if (r.id === t.id) continue;
      if (r.stav === 'PRODANO' && r.uzavreno_kdy && r.uzavreno_kdy < T) snap.push(r);
      else if (r.format === 'KUP_TED' && r.prvni_videno < T && (r.stav === 'AKTIVNI' || (r.uzavreno_kdy ?? r.naposledy_videno) > T)) snap.push({ ...r, stav: 'AKTIVNI', naposledy_videno: T });
    }
    const fl = flips.filter(f => f.prodejKdy < T || f.nakupKdy < T).map(f => ({ ...f, prodej: f.prodejKdy < T ? f.prodej : null, nakup: f.nakupKdy < T ? f.nakup : null }));
    const comps = impl.val.compsFromRows ? impl.val.compsFromRows(snap, fl) : legacyComps(snap, fl, impl.model);
    const kurz = t.mena === 'CZK' ? 1 : (t.kurz_czk ?? 0);
    const k: Candidate = {
      znacka: t.model_znacka, rada: t.model_rada, kalibr: t.model_kalibr, strojek: t.strojek, druh: t.druh as Candidate['druh'],
      jistotaModelu: t.jistota, zdroj: t.zdroj as Candidate['zdroj'], format: t.format,
      cenaCzk: 1, cenaKupTedCzk: null, postovneCzk: t.postovne != null ? t.postovne * kurz : null, dovozDph: false, poplatekKupujici: null, kurz: t.kurz_czk,
      maPopis: !!t.detail_kdy, chybiPopis: impl.model.missingFromDescription(t.popis), chybiFoto: [],
      stav: t.stav_kod === 'NEZNAMY' ? 'NEZNAMY' : 'NEFUNKCNI',
    };
    const askRatio = k.znacka ? impl.val.learnAskRatio(comps.sold.filter(c => c.zdroj === 'AUKRO'), comps.asks, k.znacka, T) : null;
    const v = impl.val.valuate(k, { ...comps, askRatio }, a, T);
    const final = t.konecna_cena_czk!;
    const won = v.maxPrihoz != null && v.maxPrihoz >= final;
    const cost = (s: number) => a.servis + s * (a.poplatkyPct + a.rezervaPct) / 100;
    const profitIfWon = v.prodej ? v.prodej.stred - cost(v.prodej.stred) - impl.val.landed(k, final) : null;
    out.push({ id: t.id, stav: t.stav_kod, nazev: t.nazev, final, v, won, profitIfWon });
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
      stav: r.stav_kod === 'NEZNAMY' ? 'NEZNAMY' : 'NEFUNKCNI',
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

function summarize(res: Result[]) {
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
  return {
    aukci: res.length, verdikty,
    vyhodne: grp(by(r => r.v.verdikt === 'VYHODNE')),
    naHrane: grp(by(r => r.v.verdikt === 'NA_HRANE')),
    doporucene: grp(by(r => r.v.verdikt === 'VYHODNE' || r.v.verdikt === 'NA_HRANE')),
    vseSMaxPrihozem: grp(by(r => (r.v.maxPrihoz ?? 0) > 1)),
    medianChybaKonecnePct: errs.length ? Math.round(errs[Math.floor(errs.length / 2)]) : null,
    kalibrace: withChance.length ? bins : null,
  };
}

async function main() {
  const impl = await loadImpl();
  const { raw, flipComps, assume } = readDb();
  const res = run(impl, raw, flipComps, assume);
  const all = summarize(res);
  const parts = Object.fromEntries([...new Set(res.map(r => r.stav))].map(s => [s, summarize(res.filter(r => r.stav === s))]));
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ impl: impl.name, predpoklady: assume, vse: all, podleStavu: parts }, null, 1)); return; }
  console.log(`Backtest radaru — ${impl.name}; předpoklady ${JSON.stringify(assume)}`);
  for (const [name, s] of [['vše', all], ...Object.entries(parts)] as [string, ReturnType<typeof summarize>][]) {
    console.log(`\n== ${name}: ${s.aukci} aukcí · verdikty ${JSON.stringify(s.verdikty)} · medián chyby odhadu konečné ceny ${s.medianChybaKonecnePct ?? '—'} %`);
    console.table({ VYHODNE: s.vyhodne, NA_HRANE: s.naHrane, doporucene: s.doporucene, 'vše s max. příhozem': s.vseSMaxPrihozem });
    if (s.kalibrace) console.table(s.kalibrace);
  }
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
