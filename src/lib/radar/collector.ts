/**
 * Watch Radar — sběr dat (fáze 1). Běží na pozadí z plánovače (scheduler.ts), každých 10 min jeden „tik":
 *
 *  1. PRŮCHOD Aukra (á 6 h): celé výpisy „Hodinky" (použité…nefunkční) a „Starožitné náramkové hodinky"
 *     → uloží / aktualizuje každou nabídku (quartz, dámské a příslušenství se přeskočí).
 *  2. VÝSLEDKY Aukra (každý tik, max. 60): nabídky po konci nebo zmizelé z úplného výpisu → detail →
 *     PRODANO (konečná cena, kusy) / NEPRODANO / ZMIZELO. Tohle jsou skutečné prodejní ceny pro výpočty.
 *  3. DETAILY kandidátů (každý tik, max. 20): nefunkční kusy do limitu → popis, všechny fotky, přesné poštovné,
 *     parametry poplatku; stav se přepočítá i podle popisu.
 *  4. eBay (á 6 h): nefunkční kusy sledovaných značek s doručením do ČR do limitu (oficiální Browse API).
 *     Prodejní ceny eBay nedává (Marketplace Insights nám nepovolil) → zmizelé = ZMIZELO, nic se nepředstírá.
 *
 * Výpadek jednoho zdroje nezastaví druhý ani Hub; stav zdroje je v RadarBeh (UI: „Aukro nedostupné").
 */
import prisma from '@/lib/prisma';
import { getSetting, setSetting } from '@/lib/settings';
import { eurRate } from '@/lib/cnb';
import { browseSearch } from '@/lib/ebay';
import { AukroUnavailable, aukroDetail, aukroSearchPage } from '@/lib/radar/aukroClient';
import {
  aukroBuyerFee, aukroCondition, aukroImages, aukroMovement, aukroOutcome, aukroShipping, CANDIDATE_STAV, fromAukroSearch, fromEbay,
  isCandidateStav, withCzk, WORKING_STAV, type AukroDetail, type AukroSekce, type EbayItem, type RadarVstup,
} from '@/lib/radar/normalize';
import { radarAccuracy, radarAssumptions, radarValuate } from '@/lib/radar/valuate';
import { radarPhotoChecks } from '@/lib/radar/vision';
import { radarPurchaseAccuracy } from '@/lib/radar/bought';
import { modelLabel } from '@/lib/radar/model';
import { COMP_STAV } from '@/lib/radar/list';

export const RADAR_KEYS = { limit: 'radar_limit_czk', brands: 'radar_znacky' } as const;
const DEFAULT_LIMIT = 3000;
const DEFAULT_BRANDS = ['seiko', 'prim'];

const SWEEP_EVERY_MS = 6 * 3600_000;
const RETRY_AFTER_FAIL_MS = 30 * 60_000;   // po výpadku zkusit znovu nejdřív za 30 min
const RESULT_DELAY_MS = 10 * 60_000;       // výsledek aukce číst 10 min po konci (Aukro dopočítá)
const RESULTS_PER_TICK = 60;
const DETAILS_PER_TICK = 20;
const MAX_PAGES = 60;                      // pojistka proti nekonečnému stránkování
const MAX_RESULT_TRIES = 6;
const DESC_MAX = 6000;

export type RadarConfig = { limitCzk: number; brands: string[] };

export async function radarConfig(): Promise<RadarConfig> {
  const limit = Number(await getSetting(RADAR_KEYS.limit, String(DEFAULT_LIMIT)));
  let brands = DEFAULT_BRANDS;
  try { const b = JSON.parse(await getSetting(RADAR_KEYS.brands, '')); if (Array.isArray(b) && b.every(x => typeof x === 'string')) brands = b; } catch { /* výchozí */ }
  return { limitCzk: Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_LIMIT, brands };
}

/** Uloží nastavení z UI (hodnoty už ověřené v API). */
export async function setRadarConfig(c: { limitCzk?: number; brands?: string[] }) {
  if (c.limitCzk != null) await setSetting(RADAR_KEYS.limit, String(c.limitCzk));
  if (c.brands) await setSetting(RADAR_KEYS.brands, JSON.stringify(c.brands));
}

const g = globalThis as unknown as { __aurivonRadar?: { busy: boolean } };
export const radarBusy = () => !!g.__aurivonRadar?.busy;

// ── Uložení ────────────────────────────────────────────────────────────

/** Pole, která se mění v čase (při každém výskytu ve výpisu se přepíšou). */
function liveFields(v: RadarVstup, czk: { kurz_czk: number | null; cena_czk: number; celkem_czk: number | null }, now: Date) {
  return {
    url: v.url, nazev: v.nazev, kategorie: v.kategorie, format: v.format,
    prodejce: v.prodejce, prodejce_hodnoceni: v.prodejce_hodnoceni, prodejce_pozitivni: v.prodejce_pozitivni,
    cena: v.cena, cena_kup_ted: v.cena_kup_ted, kurz_czk: czk.kurz_czk, cena_czk: czk.cena_czk, celkem_czk: czk.celkem_czk,
    prihazujici: v.prihazujici, sledujici: v.sledujici, konec: v.konec,
    naposledy_videno: now,
    kontrola_po: v.konec ? new Date(v.konec.getTime() + RESULT_DELAY_MS) : null,
  };
}

/**
 * Uloží jednu nabídku. Údaje z detailu (popis, fotky, přesné poštovné / poplatek, stav podle popisu) výpis nepřepíše.
 * Vrací 'new' | 'upd' | null (přeskočeno — chybí kurz u EUR).
 */
async function upsert(v: RadarVstup, kurz: number | null, now: Date): Promise<'new' | 'upd' | null> {
  const czk = withCzk(v, kurz);
  if (czk.cena_czk == null) return null;
  const live = liveFields(v, { ...czk, cena_czk: czk.cena_czk }, now);
  const key = { zdroj_externi_id: { zdroj: v.zdroj, externi_id: v.externi_id } };
  const existing = await prisma.radarNabidka.findUnique({ where: key, select: { id: true, stav: true, detail_kdy: true, postovne: true, poplatek_kupujici: true, dovoz_dph: true } });
  if (!existing) {
    await prisma.radarNabidka.create({
      data: {
        ...live, zdroj: v.zdroj, externi_id: v.externi_id, sekce: v.sekce, zeme: v.zeme,
        stav_zbozi: v.stav_zbozi, stav_kod: v.stav_kod, znacka_zdroj: v.znacka_zdroj, strojek: v.strojek, mena: v.mena,
        postovne: v.postovne, poplatek_kupujici: v.poplatek_kupujici, dovoz_dph: v.dovoz_dph,
        zacatek: v.zacatek, fotky_json: JSON.stringify(v.fotky), prvni_videno: now,
      },
    });
    return 'new';
  }
  // Po detailu má přednost přesné poštovné z detailu; cena až k vám se přepočítá s ním.
  const ship = existing.detail_kdy ? existing.postovne : v.postovne;
  const fee = v.zdroj === 'AUKRO' ? aukroBuyerFee(v.format === 'KUP_TED' && v.cena_kup_ted ? v.cena_kup_ted : v.cena) : v.poplatek_kupujici;
  const recomputed = withCzk({ ...v, postovne: ship, poplatek_kupujici: fee }, kurz);
  await prisma.radarNabidka.update({
    where: key,
    data: {
      ...live, celkem_czk: recomputed.celkem_czk, poplatek_kupujici: fee,
      ...(existing.detail_kdy ? {} : { postovne: v.postovne, stav_zbozi: v.stav_zbozi, stav_kod: v.stav_kod, strojek: v.strojek, znacka_zdroj: v.znacka_zdroj }),
      // Znovu ve výpisu = zase aktivní (např. prodloužená aukce, kterou jsme mezitím označili jako zmizelou).
      ...(existing.stav !== 'AKTIVNI' ? { stav: 'AKTIVNI', uzavreno_kdy: null, konecna_cena: null, konecna_cena_czk: null, prodano_ks: null, kontrola_pokusy: 0 } : {}),
    },
  });
  return 'upd';
}

async function startRun(zdroj: 'AUKRO' | 'EBAY', typ: 'PRUCHOD' | 'VYSLEDKY' | 'DETAILY') {
  return prisma.radarBeh.create({ data: { zdroj, typ } });
}
async function endRun(id: number, data: { ok: boolean; uplny?: boolean; pozadavku: number; nalezeno?: number; novych?: number; uzavreno?: number; chyba?: string | null }) {
  await prisma.radarBeh.update({ where: { id }, data: { ...data, chyba: data.chyba?.slice(0, 500) ?? null, konec: new Date() } }).catch(() => {});
}

async function lastRun(zdroj: 'AUKRO' | 'EBAY', typ: 'PRUCHOD') {
  return prisma.radarBeh.findFirst({ where: { zdroj, typ, konec: { not: null } }, orderBy: { zacatek: 'desc' } });
}

/** Je čas na průchod? (pravidelně á 6 h; po neúspěchu nejdřív za 30 min) */
async function sweepDue(zdroj: 'AUKRO' | 'EBAY', force: boolean) {
  if (force) return true;
  const last = await lastRun(zdroj, 'PRUCHOD');
  if (!last) return true;
  const age = Date.now() - last.zacatek.getTime();
  return last.ok ? age >= SWEEP_EVERY_MS : age >= RETRY_AFTER_FAIL_MS;
}

// ── 1. Průchod Aukra ───────────────────────────────────────────────────

export async function aukroSweep() {
  const run = await startRun('AUKRO', 'PRUCHOD');
  const now = new Date();
  let req = 0, found = 0, fresh = 0, complete = true;
  try {
    for (const sekce of ['hodinky', 'starozitne'] as AukroSekce[]) {
      let total = 1;
      for (let page = 0; page < total && page < MAX_PAGES; page++) {
        const p = await aukroSearchPage(sekce, page);
        req++;
        total = p.totalPages;
        for (const it of p.items) {
          const v = fromAukroSearch(it, sekce);
          if ('skip' in v) continue;
          found++;
          if ((await upsert(v, null, now)) === 'new') fresh++;
        }
        if (p.items.length === 0) break;
      }
      if (total > MAX_PAGES) complete = false;
    }
    // Úplný průchod: aktivní nabídky, které ve výpisu nebyly a ještě neměly skončit → zjistit proč (prodáno přes Kup teď / staženo).
    let missing = 0;
    if (complete) {
      const r = await prisma.radarNabidka.updateMany({
        where: { zdroj: 'AUKRO', stav: 'AKTIVNI', naposledy_videno: { lt: now }, OR: [{ kontrola_po: null }, { kontrola_po: { gt: now } }] },
        data: { kontrola_po: now },
      });
      missing = r.count;
    }
    await endRun(run.id, { ok: true, uplny: complete, pozadavku: req, nalezeno: found, novych: fresh, uzavreno: missing });
    return { ok: true, req, found, fresh, missing };
  } catch (e) {
    await endRun(run.id, { ok: false, pozadavku: req, nalezeno: found, novych: fresh, chyba: errText(e) });
    throw e;
  }
}

// ── 2. Výsledky skončených / zmizelých nabídek ─────────────────────────

/** Údaje, které detail zpřesní (popis, fotky, poštovné, poplatek, stav i podle popisu). */
function detailFields(d: AukroDetail, row: { nazev: string; format: string; cena: number; cena_kup_ted: number | null }) {
  const desc = (d.descriptionStripped || '').replace(/\s+/g, ' ').trim().slice(0, DESC_MAX);
  const text = `${row.nazev} ${desc}`;
  const cond = aukroCondition(d.attributes, text);
  const ship = aukroShipping(d);
  const base = row.format === 'KUP_TED' && row.cena_kup_ted ? row.cena_kup_ted : row.cena;
  const fee = aukroBuyerFee(base, d.buyerProtectionFeeInfo);
  const fotky = aukroImages(d);
  const seller = typeof d.seller === 'object' ? d.seller : undefined;
  return {
    popis: desc || null, stav_kod: cond.kod, stav_zbozi: cond.raw, strojek: aukroMovement(d.attributes, row.nazev, desc),
    postovne: ship, poplatek_kupujici: fee, celkem_czk: Math.round((base + (ship ?? 0) + fee) * 100) / 100,
    ...(fotky.length ? { fotky_json: JSON.stringify(fotky) } : {}),
    ...(seller ? { prodejce: seller.showName ?? undefined, prodejce_hodnoceni: seller.feedbackUniqueUserCount ?? seller.rating ?? undefined, prodejce_pozitivni: seller.positiveFeedbackPercentage ?? undefined } : {}),
    prihazujici: row.format === 'KUP_TED' ? null : (d.biddersCount ?? undefined),
    sledujici: d.watchingUserCount ?? undefined,
    detail_kdy: new Date(),
  };
}

export async function aukroResults(limit = RESULTS_PER_TICK) {
  const due = await prisma.radarNabidka.findMany({
    where: { zdroj: 'AUKRO', stav: 'AKTIVNI', kontrola_po: { lte: new Date() } },
    orderBy: { kontrola_po: 'asc' }, take: limit,
    select: { id: true, externi_id: true, sekce: true, nazev: true, format: true, cena: true, cena_kup_ted: true, kontrola_pokusy: true },
  });
  if (!due.length) return { req: 0, closed: 0 };
  const run = await startRun('AUKRO', 'VYSLEDKY');
  let req = 0, closed = 0;
  try {
    for (const row of due) {
      let d: AukroDetail | null;
      try {
        d = await aukroDetail(row.externi_id, row.sekce as AukroSekce);
        req++;
      } catch (e) {
        if (e instanceof AukroUnavailable && (e.status == null || e.status === 429 || e.status === 403 || e.status >= 500)) throw e; // celé Aukro nejede → skončit tik
        const tries = row.kontrola_pokusy + 1;
        await prisma.radarNabidka.update({
          where: { id: row.id },
          data: tries >= MAX_RESULT_TRIES
            ? { stav: 'ZMIZELO', uzavreno_kdy: new Date(), kontrola_pokusy: tries, kontrola_po: null }
            : { kontrola_pokusy: tries, kontrola_po: new Date(Date.now() + tries * 3600_000) },
        });
        continue;
      }
      const out = aukroOutcome(d);
      const extra = d ? detailFields(d, row) : {};
      // Popis prozradil quartz → pro dílnu bez ceny, ani jako srovnávací prodej.
      // Koupený kus (vazba na flip) zůstává — deleteMany s zakazka_id: null ho nesmaže.
      if ('strojek' in extra && extra.strojek === 'QUARTZ') { await prisma.radarNabidka.deleteMany({ where: { id: row.id, zakazka_id: null } }); continue; }
      if (out.stav === 'AKTIVNI') {
        // Ještě běží (prodloužená aukce, nebo jen vypadla z výpisu kvůli změně kategorie / stavu).
        const konec = out.konec;
        await prisma.radarNabidka.update({
          where: { id: row.id },
          data: { ...extra, konec, naposledy_videno: new Date(), kontrola_pokusy: row.kontrola_pokusy + 1,
            kontrola_po: konec && konec.getTime() > Date.now() ? new Date(konec.getTime() + RESULT_DELAY_MS) : new Date(Date.now() + 6 * 3600_000) },
        });
        continue;
      }
      closed++;
      await prisma.radarNabidka.update({
        where: { id: row.id },
        data: {
          ...extra, stav: out.stav, uzavreno_kdy: new Date(), kontrola_po: null,
          ...(out.stav === 'PRODANO' ? { konecna_cena: out.cena, konecna_cena_czk: out.cena, prodano_ks: out.ks } : {}),
        },
      });
    }
    await endRun(run.id, { ok: true, pozadavku: req, nalezeno: due.length, uzavreno: closed });
    return { req, closed };
  } catch (e) {
    await endRun(run.id, { ok: false, pozadavku: req, nalezeno: due.length, uzavreno: closed, chyba: errText(e) });
    throw e;
  }
}

// ── 3. Detaily kandidátů ───────────────────────────────────────────────

/**
 * Kandidáti, u kterých je potřeba popis: nefunkční / poškozené do limitu (obnova á 3 dny)
 * a kusy s neuvedeným stavem (starožitnosti píšou stav až do popisu) — jen jednou: sledované značky
 * a každý kandidát s poznanou značkou (CANDIDATE_STAV — radar je oceňuje, popis ověří stav i chybějící díl).
 */
export async function aukroCandidateDetails(cfg: RadarConfig, limit = DETAILS_PER_TICK) {
  const stale = new Date(Date.now() - 3 * 86400_000);
  const brandMatch = cfg.brands.flatMap(b => [{ nazev: { contains: b } }, { znacka_zdroj: { contains: b } }]);
  const rows = await prisma.radarNabidka.findMany({
    where: {
      zdroj: 'AUKRO', stav: 'AKTIVNI', cena_czk: { lte: cfg.limitCzk },
      OR: [
        { stav_kod: { in: [...CANDIDATE_STAV.filter(k => k !== 'NEZNAMY'), 'POSKOZENO'] }, OR: [{ detail_kdy: null }, { detail_kdy: { lt: stale } }] },
        { stav_kod: 'NEZNAMY', detail_kdy: null, OR: [...brandMatch, { model_znacka: { not: null }, druh: 'HODINKY' }] },
      ],
    },
    orderBy: [{ detail_kdy: { sort: 'asc', nulls: 'first' } }, { stav_kod: 'asc' }, { konec: 'asc' }], take: limit,
    select: { id: true, externi_id: true, sekce: true, nazev: true, format: true, cena: true, cena_kup_ted: true },
  });
  if (!rows.length) return { req: 0 };
  const run = await startRun('AUKRO', 'DETAILY');
  let req = 0;
  try {
    for (const row of rows) {
      const d = await aukroDetail(row.externi_id, row.sekce as AukroSekce);
      req++;
      if (!d) { await prisma.radarNabidka.update({ where: { id: row.id }, data: { kontrola_po: new Date() } }); continue; } // výsledky ji uzavřou
      const out = aukroOutcome(d);
      const fields = detailFields(d, row);
      if (fields.strojek === 'QUARTZ') { await prisma.radarNabidka.deleteMany({ where: { id: row.id, zakazka_id: null } }); continue; }
      await prisma.radarNabidka.update({
        where: { id: row.id },
        data: { ...fields, ...(out.stav !== 'AKTIVNI' ? { kontrola_po: new Date() } : {}) },
      });
    }
    await endRun(run.id, { ok: true, pozadavku: req, nalezeno: rows.length });
    return { req };
  } catch (e) {
    await endRun(run.id, { ok: false, pozadavku: req, nalezeno: rows.length, chyba: errText(e) });
    throw e;
  }
}

// ── 4. eBay ────────────────────────────────────────────────────────────

export async function ebaySweep(cfg: RadarConfig) {
  const run = await startRun('EBAY', 'PRUCHOD');
  const now = new Date();
  let req = 0, found = 0, fresh = 0;
  try {
    const kurz = await eurRate();
    // Horní mez ceny v EUR pro dotaz; přesný limit (s poštovným a DPH) řeší až výpočet. +10 % rezerva na kurz.
    const maxEur = Math.ceil((cfg.limitCzk / kurz) * 1.1);
    for (const brand of cfg.brands) {
      for (let offset = 0; offset < 400; offset += 100) {
        const { total, items } = await browseSearch(brand, {
          filter: `conditionIds:{7000},deliveryCountry:CZ,price:[..${maxEur}],priceCurrency:EUR`,
          deliveryCountry: 'CZ', limit: 100, offset,
        });
        req++;
        for (const it of items as EbayItem[]) {
          const v = fromEbay(it);
          if ('skip' in v) continue;
          found++;
          if ((await upsert(v, kurz, now)) === 'new') fresh++;
        }
        if (offset + 100 >= total || items.length < 100) break;
      }
    }
    // eBay neprozradí, jestli zmizelý kus prodal — jen ZMIZELO (bez ceny, nepočítá se jako prodej).
    const gone = await prisma.radarNabidka.updateMany({
      where: { zdroj: 'EBAY', stav: 'AKTIVNI', naposledy_videno: { lt: now } },
      data: { stav: 'ZMIZELO', uzavreno_kdy: now, kontrola_po: null },
    });
    await endRun(run.id, { ok: true, uplny: true, pozadavku: req, nalezeno: found, novych: fresh, uzavreno: gone.count });
    return { req, found, fresh, gone: gone.count };
  } catch (e) {
    await endRun(run.id, { ok: false, pozadavku: req, nalezeno: found, novych: fresh, chyba: errText(e) });
    throw e;
  }
}

// ── Úklid ──────────────────────────────────────────────────────────────

/**
 * Neprodané / zmizelé po 45 dnech pryč (prodané zůstávají — jsou to data pro ceny); záznamy běhů po 60 dnech.
 * Koupené přes radar zůstávají vždy: kus z eBay skončí jako ZMIZELO a zakázka na něj odkazuje.
 */
export async function radarCleanup() {
  const old = new Date(Date.now() - 45 * 86400_000);
  const a = await prisma.radarNabidka.deleteMany({ where: { stav: { in: ['NEPRODANO', 'ZMIZELO'] }, uzavreno_kdy: { lt: old }, zakazka_id: null } });
  const b = await prisma.radarBeh.deleteMany({ where: { zacatek: { lt: new Date(Date.now() - 60 * 86400_000) } } });
  return { nabidky: a.count, behy: b.count };
}

// ── Tik plánovače ──────────────────────────────────────────────────────

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Jeden krok sběru. Nikdy nevyhodí výjimku; vrací shrnutí pro log. */
export async function radarTick(opts: { force?: boolean } = {}) {
  const state = (g.__aurivonRadar ??= { busy: false });
  if (state.busy) return { busy: true as const };
  state.busy = true;
  const log: string[] = [];
  try {
    const cfg = await radarConfig();
    // Aukro: průchod → výsledky → detaily. Výpadek Aukra ukončí jen Aukro část.
    try {
      if (await sweepDue('AUKRO', !!opts.force)) {
        const r = await aukroSweep();
        log.push(`Aukro průchod: ${r.found} nabídek (${r.fresh} nových, ${r.missing} ke kontrole), ${r.req} dotazů`);
      }
      const res = await aukroResults();
      if (res.req) log.push(`Aukro výsledky: ${res.closed} uzavřeno z ${res.req}`);
      const det = await aukroCandidateDetails(cfg);
      if (det.req) log.push(`Aukro detaily: ${det.req}`);
    } catch (e) {
      log.push(`Aukro nedostupné: ${errText(e)}`);
    }
    try {
      if (await sweepDue('EBAY', !!opts.force)) {
        const r = await ebaySweep(cfg);
        log.push(`eBay: ${r.found} nabídek (${r.fresh} nových, ${r.gone} zmizelo), ${r.req} dotazů`);
      }
    } catch (e) {
      log.push(`eBay nedostupné: ${errText(e)}`);
    }
    if (new Date().getHours() === 4) await radarCleanup().catch(() => {});
    // Fotky (Gemini) před oceněním, ať se nový výsledek promítne hned. Výpadek AI sběr ani ocenění nezastaví.
    const foto = await radarPhotoChecks();
    if (foto.checked || foto.failed) log.push(`Fotky AI: ${foto.checked} zkontrolováno${foto.failed ? `, ${foto.failed} nešlo` : ''}`);
    else if (foto.skipped && !foto.skipped.startsWith('denní strop')) log.push(`Fotky AI: ${foto.skipped}`);
    // Ocenění je čistě lokální výpočet — běží i při výpadku obou zdrojů (nová data o prodejích, změna předpokladů).
    try {
      const v = await radarValuate(cfg.limitCzk);
      log.push(`Ocenění: ${v.kandidatu} kandidátů (srovnání: ${v.srovnani.prodano} prodaných, ${v.srovnani.nabidky} nabídek, ${v.srovnani.nakupy} nákupů)${v.quartz ? `, ${v.quartz} quartz odstraněno` : ''}`);
    } catch (e) {
      log.push(`Ocenění selhalo: ${errText(e)}`);
    }
  } finally {
    state.busy = false;
  }
  return { busy: false as const, log };
}

// ── Stav pro UI / API ──────────────────────────────────────────────────

export async function radarStatus() {
  const zdroje = [];
  for (const zdroj of ['AUKRO', 'EBAY'] as const) {
    const [sweep, last] = await Promise.all([
      lastRun(zdroj, 'PRUCHOD'),
      prisma.radarBeh.findFirst({ where: { zdroj, konec: { not: null } }, orderBy: { zacatek: 'desc' } }),
    ]);
    zdroje.push({
      zdroj,
      dostupne: last ? last.ok : null,
      chyba: last && !last.ok ? last.chyba : null,
      posledni_beh: last?.konec?.toISOString() ?? null,
      posledni_pruchod: sweep?.ok ? sweep.konec?.toISOString() ?? null : null,
      pruchod_nalezeno: sweep?.ok ? sweep.nalezeno : null,
    });
  }
  const group = await prisma.radarNabidka.groupBy({ by: ['zdroj', 'stav', 'stav_kod'], _count: { _all: true } });
  const count = (f: (r: (typeof group)[number]) => boolean) => group.filter(f).reduce((a, r) => a + r._count._all, 0);
  const now = new Date();
  // Už koupené kusy (inzerát ještě visí) do „nejlepšího" ani „končí brzy" nepatří.
  const doporucene = { stav: 'AKTIVNI', stav_kod: { in: [...CANDIDATE_STAV] }, verdikt: { in: ['VYHODNE', 'NA_HRANE'] }, zakazka_id: null };
  const [cfg, verdikty, presnost, nakupy, nejlepsi, koncibrzy] = await Promise.all([
    radarConfig(),
    prisma.radarNabidka.groupBy({ by: ['verdikt'], where: { stav: 'AKTIVNI', stav_kod: { in: [...CANDIDATE_STAV] } }, _count: { _all: true } }),
    radarAccuracy(),
    radarPurchaseAccuracy(),
    // Pro souhrn nahoře: nejlepší doporučený kus a doporučené aukce, které brzy končí.
    prisma.radarNabidka.findFirst({
      where: { ...doporucene, zisk_nizky: { not: null } }, orderBy: { zisk_nizky: 'desc' },
      select: { id: true, zisk_nizky: true, model_znacka: true, model_rada: true, model_kalibr: true, verdikt: true },
    }),
    prisma.radarNabidka.count({ where: { ...doporucene, format: { not: 'KUP_TED' }, konec: { gt: now, lte: new Date(now.getTime() + 86400_000) } } }),
  ]);
  return {
    busy: radarBusy(), config: cfg, predpoklady: await radarAssumptions(cfg.limitCzk), zdroje,
    verdikty: Object.fromEntries(verdikty.map(v => [v.verdikt ?? 'NEOCENENO', v._count._all])),
    presnost,
    // Kusy koupené přes radar („Koupil jsem") a jak se trefil odhad prodejní ceny po prodeji.
    nakupy,
    nejlepsi: nejlepsi ? { id: nejlepsi.id, zisk: Math.round(nejlepsi.zisk_nizky!), verdikt: nejlepsi.verdikt, model: nejlepsi.model_znacka ? modelLabel({ znacka: nejlepsi.model_znacka, rada: nejlepsi.model_rada, kalibr: nejlepsi.model_kalibr }) : null } : null,
    koncibrzy,
    pocty: {
      aktivni: count(r => r.stav === 'AKTIVNI'),
      kandidati: count(r => r.stav === 'AKTIVNI' && isCandidateStav(r.stav_kod)),
      prodano: count(r => r.stav === 'PRODANO'),
      prodano_funkcni: count(r => r.stav === 'PRODANO' && (WORKING_STAV as readonly string[]).includes(r.stav_kod)),
      prodano_nefunkcni: count(r => r.stav === 'PRODANO' && r.stav_kod === 'NEFUNKCNI'),
      prodano_neuvedeno: count(r => r.stav === 'PRODANO' && r.stav_kod === 'NEZNAMY'),
      neprodano: count(r => r.stav === 'NEPRODANO'),
      zmizelo: count(r => r.stav === 'ZMIZELO'),
      ceka_na_vysledek: await prisma.radarNabidka.count({ where: { stav: 'AKTIVNI', kontrola_po: { lte: new Date() } } }),
      // Prodané kusy, ze kterých radar počítá (celé náramkové hodinky, funkční i nefunkční) = záložka „Prodané (srovnání)".
      srovnani: await prisma.radarNabidka.count({ where: { stav: 'PRODANO', druh: 'HODINKY', konecna_cena_czk: { gt: 0 }, stav_kod: { in: COMP_STAV } } }),
    },
  };
}
