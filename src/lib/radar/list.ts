/**
 * Watch Radar — výpis pro záložku Radar (jen čtení z DB, žádná síť).
 *
 * Dva pohledy:
 *  - „kandidati": aktivní kandidáti (CANDIDATE_STAV: nefunkční + stav neuveden) s oceněním — co se dá koupit,
 *  - „prodane": skončené prodané kusy (funkční = cena po opravě, nefunkční = za kolik se nakupuje,
 *    stav neuveden = obojí s nižší vahou) — z čeho radar počítá.
 * Rozpad nákupu (zboží / poštovné / poplatek / DPH) se dopočítá tady, aby UI nic neodhadovalo samo.
 */
import prisma from '@/lib/prisma';
import type { Prisma } from '@/generated/prisma/client';
import { aukroBuyerFee, CANDIDATE_STAV, WORKING_STAV } from '@/lib/radar/normalize';
import { missingFromDescription, modelLabel } from '@/lib/radar/model';
import { missingParts, PART_LABEL, readFotoAi } from '@/lib/radar/vision';
import { sanceFromDuvod } from '@/lib/radar/valuation';

export const VIEWS = ['kandidati', 'prodane'] as const;
export const VERDIKT_FILTERS = ['doporucene', 'VYHODNE', 'NA_HRANE', 'NEVYHODNE', 'NAD_LIMIT', 'MALO_DAT', 'MIMO', 'vse'] as const;
export const SORTS = ['zisk', 'konec', 'cena', 'nove', 'jistota'] as const;
export const PAGE_SIZE = 40;

export type RadarQuery = {
  view: (typeof VIEWS)[number];
  verdikt: (typeof VERDIKT_FILTERS)[number];
  zdroj: 'AUKRO' | 'EBAY' | null;
  format: 'AUKCE' | 'KUP_TED' | null;
  stav: 'funkcni' | 'nefunkcni' | 'neuveden' | null; // jen pohled „prodane"
  znacka: string | null;
  q: string;
  sort: (typeof SORTS)[number];
  page: number;
};

const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);

/** Parametry z URL — jen povolené hodnoty, nic jiného se do dotazu nedostane. */
export function parseQuery(sp: URLSearchParams): RadarQuery {
  const znacka = (sp.get('znacka') ?? '').trim().toLowerCase();
  const page = Number(sp.get('page'));
  return {
    view: pick(sp.get('view'), VIEWS, 'kandidati'),
    verdikt: pick(sp.get('verdikt'), VERDIKT_FILTERS, 'doporucene'),
    zdroj: pick(sp.get('zdroj'), ['AUKRO', 'EBAY', ''] as const, '') || null,
    format: pick(sp.get('format'), ['AUKCE', 'KUP_TED', ''] as const, '') || null,
    stav: pick(sp.get('stav'), ['funkcni', 'nefunkcni', 'neuveden', ''] as const, '') || null,
    znacka: /^[a-z0-9 -]{2,30}$/.test(znacka) ? znacka : null,
    q: (sp.get('q') ?? '').trim().slice(0, 80),
    sort: pick(sp.get('sort'), SORTS, 'zisk'),
    page: Number.isInteger(page) && page >= 0 && page < 500 ? page : 0,
  };
}

const WORKING = [...WORKING_STAV];
const CANDIDATES = [...CANDIDATE_STAV];
/** Prodané kusy, ze kterých radar počítá (funkční, nefunkční, bez uvedeného stavu) — stejná čísla jako souhrn. */
export const COMP_STAV = [...WORKING_STAV, 'NEFUNKCNI', 'NEZNAMY'];

function verdiktWhere(v: RadarQuery['verdikt']): Prisma.RadarNabidkaWhereInput {
  if (v === 'doporucene') return { verdikt: { in: ['VYHODNE', 'NA_HRANE'] } };
  if (v === 'vse') return {};
  return { verdikt: v };
}

/** Společné filtry (zdroj, formát, značka, text) — bez verdiktu, ať jdou spočítat počty pro všechny verdikty. */
function baseWhere(q: RadarQuery): Prisma.RadarNabidkaWhereInput {
  const and: Prisma.RadarNabidkaWhereInput[] = [];
  if (q.view === 'kandidati') and.push({ stav: 'AKTIVNI', stav_kod: { in: CANDIDATES } });
  else {
    // Jen to, z čeho radar opravdu počítá: celé náramkové hodinky (ne konvoluty, díly, kapesní…).
    and.push({ stav: 'PRODANO', konecna_cena_czk: { gt: 0 }, druh: 'HODINKY' });
    and.push(q.stav === 'nefunkcni' ? { stav_kod: 'NEFUNKCNI' } : q.stav === 'funkcni' ? { stav_kod: { in: WORKING } } : q.stav === 'neuveden' ? { stav_kod: 'NEZNAMY' } : { stav_kod: { in: COMP_STAV } });
  }
  if (q.zdroj) and.push({ zdroj: q.zdroj });
  if (q.format === 'AUKCE') and.push({ format: { in: ['AUKCE', 'AUKCE_KUP_TED'] } });
  if (q.format === 'KUP_TED') and.push({ format: { in: ['KUP_TED', 'AUKCE_KUP_TED'] } });
  if (q.znacka) and.push({ model_znacka: q.znacka });
  if (q.q) and.push({ nazev: { contains: q.q } });
  return { AND: and };
}

function orderBy(q: RadarQuery): Prisma.RadarNabidkaOrderByWithRelationInput[] {
  if (q.view === 'prodane') return [{ uzavreno_kdy: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
  switch (q.sort) {
    case 'konec': return [{ konec: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }];
    case 'cena': return [{ cena_czk: 'asc' }, { id: 'desc' }];
    case 'nove': return [{ prvni_videno: 'desc' }, { id: 'desc' }];
    case 'jistota': return [{ jistota: { sort: 'desc', nulls: 'last' } }, { zisk_nizky: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
    // Výhodné před „na hraně" (sestupně: V > N), pak obvyklý zisk; aukce bez odhadu konce podle max. příhozu.
    default: return [...(q.verdikt === 'doporucene' ? [{ verdikt: 'desc' as const }] : []), { zisk_stredni: { sort: 'desc', nulls: 'last' } }, { max_prihoz: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }];
  }
}

const SELECT = {
  id: true, zdroj: true, url: true, nazev: true, popis: true, detail_kdy: true, format: true, foto_ai: true, foto_ai_kdy: true, foto_ai_chyba: true, stav: true, stav_kod: true, strojek: true,
  mena: true, cena: true, cena_czk: true, cena_kup_ted: true, kurz_czk: true, postovne: true, dovoz_dph: true,
  prihazujici: true, sledujici: true, konec: true, fotky_json: true, prvni_videno: true,
  prodejce: true, prodejce_hodnoceni: true, prodejce_pozitivni: true, zeme: true,
  konecna_cena_czk: true, uzavreno_kdy: true,
  model_znacka: true, model_rada: true, model_kalibr: true, druh: true,
  odhad_prodej_nizky: true, odhad_prodej_stred: true, odhad_prodej_vysoky: true, odhad_zdroj: true, odhad_pocet: true,
  odhad_konecna_czk: true, odhad_konecna_znama: true, odhad_nakup_czk: true, odhad_naklady_czk: true,
  zisk_nizky: true, zisk_stredni: true, max_prihoz: true, verdikt: true, jistota: true, duvod: true, oceneno_kdy: true,
  zakazka_id: true,
} satisfies Prisma.RadarNabidkaSelect;

type Row = Prisma.RadarNabidkaGetPayload<{ select: typeof SELECT }>;

const NEW_MS = 2 * 86400_000;
const r0 = (x: number | null) => (x == null ? null : Math.round(x));

function toItem(r: Row, now: number) {
  let foto: string | null = null;
  try { const f = JSON.parse(r.fotky_json); if (Array.isArray(f) && typeof f[0] === 'string') foto = f[0]; } catch { /* bez fotky */ }
  const kurz = r.mena === 'CZK' ? 1 : (r.kurz_czk ?? 0);
  const zbozi = r.odhad_konecna_czk ?? Math.round(r.format === 'KUP_TED' && r.cena_kup_ted != null ? r.cena_kup_ted * kurz : r.cena_czk);
  const postovne = r.postovne != null ? Math.round(r.postovne * kurz) : null;
  const poplatek = r.zdroj === 'AUKRO' ? aukroBuyerFee(zbozi) : 0;
  const dph = r.zdroj === 'EBAY' && r.dovoz_dph ? Math.round((zbozi + (postovne ?? 0)) * 0.21) : 0;
  return {
    id: r.id, zdroj: r.zdroj, url: r.url, nazev: r.nazev, format: r.format, stav: r.stav, stav_kod: r.stav_kod, strojek: r.strojek,
    model: r.model_znacka ? modelLabel({ znacka: r.model_znacka, rada: r.model_rada, kalibr: r.model_kalibr }) : null,
    znacka: r.model_znacka, druh: r.druh,
    // Popis se do UI neposílá celý — jen zmínka o chybějícím dílu a jestli ho radar vůbec četl.
    chybi: missingFromDescription(r.popis), popisCten: !!r.popis,
    // Kontrola fotek AI: co viděla chybět (jen varování), nebo proč neproběhla. null = ještě nekontrolováno.
    fotoAi: r.foto_ai_kdy ? {
      chybi: missingParts(readFotoAi(r.foto_ai)).map(p => PART_LABEL[p]),
      pozn: readFotoAi(r.foto_ai)?.pozn ?? null,
      chyba: r.foto_ai_chyba, kdy: r.foto_ai_kdy.toISOString(),
    } : null,
    foto,
    mena: r.mena, cena: r.cena, cena_czk: Math.round(r.cena_czk), cena_kup_ted_czk: r.cena_kup_ted != null ? Math.round(r.cena_kup_ted * kurz) : null,
    // Cena v měně inzerátu (u eBay EUR), ať jde porovnat s tím, co ukazuje zdroj.
    cena_puvodni: r.mena !== 'CZK' ? (r.format === 'KUP_TED' && r.cena_kup_ted != null ? r.cena_kup_ted : r.cena) : null,
    prihazujici: r.prihazujici, sledujici: r.sledujici, konec: r.konec?.toISOString() ?? null,
    nove: now - r.prvni_videno.getTime() < NEW_MS,
    prodejce: r.prodejce, prodejce_hodnoceni: r.prodejce_hodnoceni, prodejce_pozitivni: r.prodejce_pozitivni, zeme: r.zeme,
    // „Koupil jsem" → Flip zakázka (null = nekoupeno).
    zakazkaId: r.zakazka_id,
    konecna_cena_czk: r0(r.konecna_cena_czk), uzavreno_kdy: r.uzavreno_kdy?.toISOString() ?? null,
    odhad: r.verdikt ? {
      verdikt: r.verdikt, jistota: r.jistota ?? 0, duvod: r.duvod,
      prodej: r.odhad_prodej_nizky != null ? { nizky: r.odhad_prodej_nizky, stred: r.odhad_prodej_stred!, vysoky: r.odhad_prodej_vysoky!, zdroj: r.odhad_zdroj, pocet: r.odhad_pocet ?? 0 } : null,
      konecna: r.odhad_konecna_czk, konecnaZnama: !!r.odhad_konecna_znama,
      nakup: { celkem: r.odhad_nakup_czk, zbozi, postovne, poplatek, dph },
      naklady: r.odhad_naklady_czk,
      ziskNizky: r.zisk_nizky, ziskStredni: r.zisk_stredni, maxPrihoz: r.max_prihoz, sance: sanceFromDuvod(r.duvod),
      kdy: r.oceneno_kdy?.toISOString() ?? null,
    } : null,
  };
}

export type RadarItem = ReturnType<typeof toItem>;

export async function radarList(q: RadarQuery, now = Date.now()) {
  const base = baseWhere(q);
  const where: Prisma.RadarNabidkaWhereInput = q.view === 'kandidati' ? { AND: [base, verdiktWhere(q.verdikt)] } : base;
  const brandWhere: Prisma.RadarNabidkaWhereInput = q.view === 'kandidati'
    ? { stav: 'AKTIVNI', stav_kod: { in: CANDIDATES }, model_znacka: { not: null } }
    : { stav: 'PRODANO', model_znacka: { not: null } };
  const [rows, total, verdikty, znacky] = await Promise.all([
    prisma.radarNabidka.findMany({ where, orderBy: orderBy(q), skip: q.page * PAGE_SIZE, take: PAGE_SIZE, select: SELECT }),
    prisma.radarNabidka.count({ where }),
    q.view === 'kandidati' ? prisma.radarNabidka.groupBy({ by: ['verdikt'], where: base, _count: { _all: true } }) : Promise.resolve([]),
    prisma.radarNabidka.groupBy({ by: ['model_znacka'], where: brandWhere, _count: { _all: true } }),
  ]);
  return {
    items: rows.map(r => toItem(r, now)),
    total, page: q.page, pageSize: PAGE_SIZE,
    verdikty: Object.fromEntries(verdikty.map(v => [v.verdikt ?? 'NEOCENENO', v._count._all])) as Record<string, number>,
    znacky: znacky.filter(z => z.model_znacka).map(z => ({ znacka: z.model_znacka!, pocet: z._count._all })).sort((a, b) => b.pocet - a.pocet).slice(0, 20),
  };
}
