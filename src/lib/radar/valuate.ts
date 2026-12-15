/**
 * Watch Radar — přepočet modelů a ocenění v DB (běží po každém tiku sběru, ~10 min; jen lokální výpočet, bez sítě).
 *
 *  1. Model u každé nabídky (název + popis + značka ze zdroje) → model_* a druh; quartz odhalený až modelem
 *     (Seiko SQ, kalibr 7N…) se smaže, pokud zdroj neuvádí mechanický strojek.
 *  2. Srovnávací data: vaše prodané / nakoupené flipy, prodané kusy z Aukra (funkční = prodej po opravě,
 *     nefunkční = nákupní cena, bez uvedeného stavu = obojí s nižší vahou), aktivní nabídky Kup teď.
 *     Stejný kus vystavený znovu se počítá jednou.
 *  3. Ocenění aktivních kandidátů (CANDIDATE_STAV: nefunkční + stav neuveden; valuation.ts) → odhad_*, zisk_*,
 *     max_prihoz, verdikt, jistota (šance vyhrát aukci je v textu důvodu).
 * Uzavřené nabídky si ponechají poslední odhad → radarAccuracy() ho porovná se skutečnou konečnou cenou.
 */
import prisma from '@/lib/prisma';
import { getSetting } from '@/lib/settings';
import { getAssumptions } from '@/lib/marketWatch';
import { isSoldState } from '@/lib/orderStates';
import { aukroConditionStored, CANDIDATE_STAV } from '@/lib/radar/normalize';
import { missingFromDescription, modelKey, recognize, type Druh } from '@/lib/radar/model';
import { compsFromRows, learnAskRatio, valuate, type Assume, type CompRow, type Comps } from '@/lib/radar/valuation';
import { missingParts, PART_LABEL, readFotoAi } from '@/lib/radar/vision';

export const RADAR_REZERVA_KEY = 'radar_rezerva_pct';
const DEFAULT_REZERVA_PCT = 10;

/** Předpoklady pro výpočet: servis / poplatky / cílový zisk z Profit AI + rezerva radaru + limit nákupu. */
export async function radarAssumptions(limitCzk: number): Promise<Assume> {
  const [a, rez] = await Promise.all([getAssumptions(), getSetting(RADAR_REZERVA_KEY, String(DEFAULT_REZERVA_PCT))]);
  const r = Number(rez);
  return { servis: a.servis, poplatkyPct: a.poplatkyPct, cilZisk: a.cilZisk, rezervaPct: Number.isFinite(r) && r >= 0 && r <= 60 ? r : DEFAULT_REZERVA_PCT, limitCzk };
}

export async function radarValuate(limitCzk: number, now = new Date()) {
  const assume = await radarAssumptions(limitCzk);

  // ── 1. Modely ──
  const rows = await prisma.radarNabidka.findMany({
    select: {
      id: true, zdroj: true, nazev: true, popis: true, znacka_zdroj: true, strojek: true, stav: true, stav_kod: true, stav_zbozi: true, format: true, prodejce: true,
      cena: true, cena_czk: true, cena_kup_ted: true, kurz_czk: true, mena: true, postovne: true, dovoz_dph: true, poplatek_kupujici: true,
      konecna_cena_czk: true, uzavreno_kdy: true, naposledy_videno: true, detail_kdy: true,
      model_klic: true, model_jistota: true, foto_ai: true, fotky_json: true, druh: true, model_znacka: true, model_rada: true, model_kalibr: true, zakazka_id: true,
    },
  });
  const quartzIds: number[] = [];
  const modelUpdates: { id: number; data: { model_znacka?: string | null; model_rada?: string | null; model_kalibr?: string | null; model_klic?: string; model_jistota?: number; druh?: Druh; stav_kod?: string } }[] = [];
  for (const r of rows) {
    // Stav z uloženého parametru + názvu + popisu (pravidla se zpřesňují; uložená data se tím opraví i zpětně).
    if (r.zdroj === 'AUKRO') {
      const kod = aukroConditionStored(r.stav_zbozi, r.nazev, r.popis);
      if (kod !== r.stav_kod) { modelUpdates.push({ id: r.id, data: { stav_kod: kod } }); r.stav_kod = kod; }
    }
    const m = recognize(r.nazev, r.popis, r.znacka_zdroj);
    // Koupený kus (vazba na flip) se nemaže nikdy — jen se dál nepočítá do srovnání.
    if (m.quartz && r.strojek === 'NEZNAMY' && !r.zakazka_id) { quartzIds.push(r.id); continue; }
    const key = modelKey(m);
    if (key !== r.model_klic || m.druh !== r.druh || m.jistota !== r.model_jistota) {
      const data = { model_znacka: m.znacka, model_rada: m.rada, model_kalibr: m.kalibr, model_klic: key, model_jistota: m.jistota, druh: m.druh };
      modelUpdates.push({ id: r.id, data });
      Object.assign(r, data);
    }
  }
  if (quartzIds.length) await prisma.radarNabidka.deleteMany({ where: { id: { in: quartzIds } } });
  for (let i = 0; i < modelUpdates.length; i += 200) {
    await prisma.$transaction(modelUpdates.slice(i, i + 200).map(u => prisma.radarNabidka.update({ where: { id: u.id }, data: u.data })));
  }
  // Počet fotek (jen po detailu — výpis dává jen titulní fotku): konečná cena aukce s ním roste (valuation.ts FOTO_BETA).
  const withFotek = rows.map(r => Object.assign(r, { fotek: r.detail_kdy ? photoCount(r.fotky_json) : null }));
  const live = withFotek.filter(r => !quartzIds.includes(r.id) && r.druh === 'HODINKY');

  // ── 2. Srovnávací data ──
  const { sold, buys, buysNeznamy, asks } = await buildComps(live);

  const ratios = new Map<string, number | null>();
  const ratioFor = (b: string) => { if (!ratios.has(b)) ratios.set(b, learnAskRatio(sold.filter(c => c.zdroj === 'AUKRO'), asks, b, now)); return ratios.get(b)!; };

  // ── 3. Ocenění kandidátů ──
  const cands = withFotek.filter(r => !quartzIds.includes(r.id) && r.stav === 'AKTIVNI' && (CANDIDATE_STAV as readonly string[]).includes(r.stav_kod));
  const updates = cands.map(r => {
    const k = r.mena === 'CZK' ? 1 : (r.kurz_czk ?? 0);
    const v = valuate({
      znacka: r.model_znacka, rada: r.model_rada, kalibr: r.model_kalibr, strojek: r.strojek, druh: (r.druh ?? 'HODINKY') as Druh,
      jistotaModelu: r.model_jistota ?? 0, zdroj: r.zdroj as 'AUKRO' | 'EBAY', format: r.format,
      cenaCzk: r.cena_czk, cenaKupTedCzk: r.cena_kup_ted != null ? r.cena_kup_ted * k : null,
      postovneCzk: r.postovne != null ? r.postovne * k : null, dovozDph: r.dovoz_dph, poplatekKupujici: r.poplatek_kupujici, kurz: r.kurz_czk,
      maPopis: !!r.detail_kdy, chybiPopis: missingFromDescription(r.popis), stav: r.stav_kod === 'NEZNAMY' ? 'NEZNAMY' : 'NEFUNKCNI',
      chybiFoto: missingParts(readFotoAi(r.foto_ai)).map(p => PART_LABEL[p]),
      fotek: r.fotek,
    }, { sold, asks, buys, buysNeznamy, askRatio: r.model_znacka ? ratioFor(r.model_znacka) : null }, assume, now);
    return prisma.radarNabidka.update({
      where: { id: r.id },
      data: {
        odhad_prodej_nizky: v.prodej?.nizky ?? null, odhad_prodej_stred: v.prodej?.stred ?? null, odhad_prodej_vysoky: v.prodej?.vysoky ?? null,
        odhad_zdroj: v.prodej?.zdroj ?? null, odhad_uroven: v.prodej?.uroven ?? null, odhad_pocet: v.prodej?.pocet ?? null,
        odhad_konecna_czk: v.konecna, odhad_konecna_znama: v.konecnaZnama, odhad_nakup_czk: v.nakup, odhad_naklady_czk: v.naklady,
        zisk_nizky: v.ziskNizky, zisk_stredni: v.ziskStredni, max_prihoz: v.maxPrihoz, verdikt: v.verdikt, jistota: v.jistota, duvod: v.duvod,
        oceneno_kdy: now,
      },
    });
  });
  for (let i = 0; i < updates.length; i += 200) await prisma.$transaction(updates.slice(i, i + 200));

  return { modely: modelUpdates.length, quartz: quartzIds.length, kandidatu: cands.length, srovnani: { prodano: sold.length, nabidky: asks.length, nakupy: buys.length, bezStavu: buysNeznamy.length } };
}

export type { CompRow } from '@/lib/radar/valuation';

/** Počet fotek z uloženého JSON (neplatný = null). */
export function photoCount(json: string | null | undefined): number | null {
  try { const f = JSON.parse(json ?? ''); return Array.isArray(f) ? f.length : null; } catch { return null; }
}

/** Srovnávací data pro ocenění i navržené značky (stejná čísla na obou místech) — výpočet v compsFromRows. */
export async function buildComps(live: CompRow[]): Promise<Comps> {
  // Vaše flipy: prodej = prodejní cena (EUR přepočtené kurzem dne prodeje), nákup = nákupní cena (> 0).
  const flips = await prisma.zakazka.findMany({ where: { typ_zakazky: 'Flip' }, select: { znacka: true, model: true, kalibr: true, stav: true, nakupni_cena: true, prodano_za: true, prodano_mena: true, prodano_kurz: true, prodano_kdy: true, prijato_kdy: true } });
  return compsFromRows(live, flips.map(z => {
    const sale = z.prodano_za && (z.prodano_mena !== 'EUR' || z.prodano_kurz) ? z.prodano_za * (z.prodano_mena === 'EUR' ? z.prodano_kurz! : 1) : null;
    return {
      text: `${z.znacka} ${z.model ?? ''} ${z.kalibr ?? ''}`, prodej: isSoldState(z.stav) ? sale : null,
      prodejKdy: z.prodano_kdy ?? z.prijato_kdy, nakup: z.nakupni_cena, nakupKdy: z.prijato_kdy,
    };
  }));
}

/**
 * Přesnost odhadu konečné ceny aukcí: u prodaných nefunkčních kusů, které radar ocenil s odhadem „z dat",
 * medián odchylky odhadu od skutečné konečné ceny (v %). Bez dat null.
 */
export async function radarAccuracy() {
  const rows = await prisma.radarNabidka.findMany({
    where: { stav: 'PRODANO', stav_kod: { in: [...CANDIDATE_STAV] }, odhad_konecna_znama: true, odhad_konecna_czk: { not: null }, konecna_cena_czk: { gt: 0 } },
    select: { odhad_konecna_czk: true, konecna_cena_czk: true },
  });
  if (!rows.length) return { aukce: 0, medianChybaPct: null as number | null };
  const errs = rows.map(r => Math.abs(r.odhad_konecna_czk! - r.konecna_cena_czk!) / r.konecna_cena_czk! * 100).sort((a, b) => a - b);
  const mid = errs.length / 2;
  return { aukce: rows.length, medianChybaPct: Math.round(errs.length % 2 ? errs[Math.floor(mid)] : (errs[mid - 1] + errs[mid]) / 2) };
}
