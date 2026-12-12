/**
 * Watch Radar — přepočet modelů a ocenění v DB (běží po každém tiku sběru, ~10 min; jen lokální výpočet, bez sítě).
 *
 *  1. Model u každé nabídky (název + popis + značka ze zdroje) → model_* a druh; quartz odhalený až modelem
 *     (Seiko SQ, kalibr 7N…) se smaže, pokud zdroj neuvádí mechanický strojek.
 *  2. Srovnávací data: vaše prodané / nakoupené flipy, prodané kusy z Aukra (funkční = prodej po opravě,
 *     nefunkční = nákupní cena), aktivní nabídky Kup teď. Stejný kus vystavený znovu se počítá jednou.
 *  3. Ocenění aktivních nefunkčních kusů (valuation.ts) → odhad_*, zisk_*, max_prihoz, verdikt, jistota.
 * Uzavřené nabídky si ponechají poslední odhad → radarAccuracy() ho porovná se skutečnou konečnou cenou.
 */
import prisma from '@/lib/prisma';
import { getSetting } from '@/lib/settings';
import { getAssumptions } from '@/lib/marketWatch';
import { isSoldState } from '@/lib/orderStates';
import { fold } from '@/lib/radar/normalize';
import { missingFromDescription, modelKey, recognize, type Druh } from '@/lib/radar/model';
import { learnAskRatio, valuate, type Assume, type Comp } from '@/lib/radar/valuation';
import { missingParts, PART_LABEL, readFotoAi } from '@/lib/radar/vision';

export const RADAR_REZERVA_KEY = 'radar_rezerva_pct';
const DEFAULT_REZERVA_PCT = 10;
const WORKING = new Set(['POUZITE', 'OPRAVENE', 'ZANOVNI']);

/** Předpoklady pro výpočet: servis / poplatky / cílový zisk z Profit AI + rezerva radaru + limit nákupu. */
export async function radarAssumptions(limitCzk: number): Promise<Assume> {
  const [a, rez] = await Promise.all([getAssumptions(), getSetting(RADAR_REZERVA_KEY, String(DEFAULT_REZERVA_PCT))]);
  const r = Number(rez);
  return { servis: a.servis, poplatkyPct: a.poplatkyPct, cilZisk: a.cilZisk, rezervaPct: Number.isFinite(r) && r >= 0 && r <= 60 ? r : DEFAULT_REZERVA_PCT, limitCzk };
}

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

const comp = (m: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; strojek: string }, cena: number, kdy: Date, zdroj: Comp['zdroj']): Comp | null =>
  m.model_znacka && cena > 0 ? { znacka: m.model_znacka, rada: m.model_rada, kalibr: m.model_kalibr, strojek: m.strojek, cena, kdy, zdroj } : null;

export async function radarValuate(limitCzk: number, now = new Date()) {
  const assume = await radarAssumptions(limitCzk);

  // ── 1. Modely ──
  const rows = await prisma.radarNabidka.findMany({
    select: {
      id: true, zdroj: true, nazev: true, popis: true, znacka_zdroj: true, strojek: true, stav: true, stav_kod: true, format: true, prodejce: true,
      cena: true, cena_czk: true, cena_kup_ted: true, kurz_czk: true, mena: true, postovne: true, dovoz_dph: true, poplatek_kupujici: true,
      konecna_cena_czk: true, uzavreno_kdy: true, naposledy_videno: true, detail_kdy: true,
      model_klic: true, model_jistota: true, foto_ai: true, druh: true, model_znacka: true, model_rada: true, model_kalibr: true, zakazka_id: true,
    },
  });
  const quartzIds: number[] = [];
  const modelUpdates: { id: number; data: { model_znacka: string | null; model_rada: string | null; model_kalibr: string | null; model_klic: string; model_jistota: number; druh: Druh } }[] = [];
  for (const r of rows) {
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
  const live = rows.filter(r => !quartzIds.includes(r.id) && r.druh === 'HODINKY');

  // ── 2. Srovnávací data ──
  const { sold, buys, asks } = await buildComps(live);

  const ratios = new Map<string, number | null>();
  const ratioFor = (b: string) => { if (!ratios.has(b)) ratios.set(b, learnAskRatio(sold.filter(c => c.zdroj === 'AUKRO'), asks, b, now)); return ratios.get(b)!; };

  // ── 3. Ocenění kandidátů ──
  const cands = rows.filter(r => !quartzIds.includes(r.id) && r.stav === 'AKTIVNI' && r.stav_kod === 'NEFUNKCNI');
  const updates = cands.map(r => {
    const k = r.mena === 'CZK' ? 1 : (r.kurz_czk ?? 0);
    const v = valuate({
      znacka: r.model_znacka, rada: r.model_rada, kalibr: r.model_kalibr, strojek: r.strojek, druh: (r.druh ?? 'HODINKY') as Druh,
      jistotaModelu: r.model_jistota ?? 0, zdroj: r.zdroj as 'AUKRO' | 'EBAY', format: r.format,
      cenaCzk: r.cena_czk, cenaKupTedCzk: r.cena_kup_ted != null ? r.cena_kup_ted * k : null,
      postovneCzk: r.postovne != null ? r.postovne * k : null, dovozDph: r.dovoz_dph, poplatekKupujici: r.poplatek_kupujici, kurz: r.kurz_czk,
      maPopis: !!r.detail_kdy, chybiPopis: missingFromDescription(r.popis),
      chybiFoto: missingParts(readFotoAi(r.foto_ai)).map(p => PART_LABEL[p]),
    }, { sold, asks, buys, askRatio: r.model_znacka ? ratioFor(r.model_znacka) : null }, assume, now);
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

  return { modely: modelUpdates.length, quartz: quartzIds.length, kandidatu: cands.length, srovnani: { prodano: sold.length, nabidky: asks.length, nakupy: buys.length } };
}

/** Řádek nabídky, ze kterého jde udělat srovnávací kus. */
export type CompRow = {
  stav: string; stav_kod: string; zdroj: string; format: string; prodejce: string | null; nazev: string; strojek: string;
  model_znacka: string | null; model_rada: string | null; model_kalibr: string | null;
  konecna_cena_czk: number | null; uzavreno_kdy: Date | null; naposledy_videno: Date; cena_czk: number; cena_kup_ted: number | null;
  /** Koupeno přes radar → kus už je ve vašich flipech (nákupní cena), z Aukra se podruhé nepočítá. */
  zakazka_id: number | null;
};

/**
 * Srovnávací data pro ocenění i navržené značky (stejná čísla na obou místech):
 * sold = prodej po opravě (prodané funkční z Aukra + vaše prodané flipy), buys = nákup nefunkčního (prodané nefunkční
 * z Aukra + vaše nákupní ceny), asks = aktivní nabídky Kup teď funkčních kusů z Aukra. `live` = jen celé náramkové hodinky.
 */
export async function buildComps(live: CompRow[]): Promise<{ sold: Comp[]; buys: Comp[]; asks: Comp[] }> {
  // Kus koupený přes „Koupil jsem" je týž nákup jako nákupní cena flipu níž → počítá se jednou (vaše skutečná cena).
  const soldRows = dedupe(live.filter(r => r.stav === 'PRODANO' && r.konecna_cena_czk && r.uzavreno_kdy && !r.zakazka_id).map(r => ({ ...r, kdy: r.uzavreno_kdy! })));
  const sold: Comp[] = []; const buys: Comp[] = []; const asks: Comp[] = [];
  for (const r of soldRows) {
    const c = comp(r, r.konecna_cena_czk!, r.kdy, 'AUKRO');
    if (!c) continue;
    if (WORKING.has(r.stav_kod)) sold.push(c); else if (r.stav_kod === 'NEFUNKCNI') buys.push(c);
  }
  const askRows = dedupe(live.filter(r => r.stav === 'AKTIVNI' && r.zdroj === 'AUKRO' && r.format === 'KUP_TED' && WORKING.has(r.stav_kod)).map(r => ({ ...r, kdy: r.naposledy_videno })));
  for (const r of askRows) { const c = comp(r, r.cena_kup_ted ?? r.cena_czk, r.kdy, 'NABIDKA'); if (c) asks.push(c); }

  // Vaše flipy: prodej = prodejní cena (EUR přepočtené kurzem dne prodeje), nákup = nákupní cena (> 0).
  const flips = await prisma.zakazka.findMany({ where: { typ_zakazky: 'Flip' }, select: { znacka: true, model: true, kalibr: true, stav: true, nakupni_cena: true, prodano_za: true, prodano_mena: true, prodano_kurz: true, prodano_kdy: true, prijato_kdy: true } });
  for (const z of flips) {
    const m = recognize(`${z.znacka} ${z.model ?? ''} ${z.kalibr ?? ''}`);
    if (!m.znacka || m.quartz) continue;
    const mm = { model_znacka: m.znacka, model_rada: m.rada, model_kalibr: m.kalibr, strojek: 'NEZNAMY' };
    const sale = z.prodano_za && (z.prodano_mena !== 'EUR' || z.prodano_kurz) ? z.prodano_za * (z.prodano_mena === 'EUR' ? z.prodano_kurz! : 1) : null;
    if (isSoldState(z.stav) && sale) { const c = comp(mm, sale, z.prodano_kdy ?? z.prijato_kdy, 'VLASTNI'); if (c) sold.push(c); }
    if (z.nakupni_cena && z.nakupni_cena > 0) { const c = comp(mm, z.nakupni_cena, z.prijato_kdy, 'VLASTNI'); if (c) buys.push(c); }
  }
  // Vlastní záznamy nemají strojek → u úrovně „značka + strojek" se nepočítají, ostatní úrovně ano.
  return { sold, buys, asks };
}

/**
 * Přesnost odhadu konečné ceny aukcí: u prodaných nefunkčních kusů, které radar ocenil s odhadem „z dat",
 * medián odchylky odhadu od skutečné konečné ceny (v %). Bez dat null.
 */
export async function radarAccuracy() {
  const rows = await prisma.radarNabidka.findMany({
    where: { stav: 'PRODANO', stav_kod: 'NEFUNKCNI', odhad_konecna_znama: true, odhad_konecna_czk: { not: null }, konecna_cena_czk: { gt: 0 } },
    select: { odhad_konecna_czk: true, konecna_cena_czk: true },
  });
  if (!rows.length) return { aukce: 0, medianChybaPct: null as number | null };
  const errs = rows.map(r => Math.abs(r.odhad_konecna_czk! - r.konecna_cena_czk!) / r.konecna_cena_czk! * 100).sort((a, b) => a - b);
  const mid = errs.length / 2;
  return { aukce: rows.length, medianChybaPct: Math.round(errs.length % 2 ? errs[Math.floor(mid)] : (errs[mid - 1] + errs[mid]) / 2) };
}
