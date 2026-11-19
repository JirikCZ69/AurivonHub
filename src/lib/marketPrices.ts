/**
 * Inzerované ceny na eBay (Browse API) pro Profit AI → Hledat.
 *
 * Poctivě: jsou to ceny AKTIVNÍCH nabídek (bez poštovného), ne prodejní ceny — prodejní data eBay zdarma nedává.
 * Vyřazuje se: quartz, díly / konvoluty / defektní kusy a vlastní inzeráty Aurivonu; od jednoho prodejce max. 3 kusy.
 * Statistika podle počtu: < 5 kusů → jen „málo dat", < 10 → rozpětí min–max, ≥ 10 → medián a kvartily.
 * Každý dotaz se drží 24 h v DB (MarketPriceSnapshot), takže limit eBay (5000/den) se nikdy nepřiblíží.
 */
import prisma from '@/lib/prisma';
import { browseSearch, type BrowseItem } from '@/lib/ebay';
import { eurRate } from '@/lib/cnb';

const OWN_SELLERS = new Set(['aurivon_watch']);
const EXCLUDE = /\b(quartz|quarz|ersatzteil\w*|konvolut|defekt|bastler\w*|for parts|spare parts|parts only|nur geh(ä|ae)use|zifferblatt only|dial only)\b/i;
const CACHE_MS = 24 * 3600_000;

export type PriceSample = { title: string; price: number; currency: string; url: string; condition: string | null; country: string | null; seller?: string | null };
export type PriceStats = {
  dotaz: string; marketplace: string; vytvoreno: string; celkem: number; pocet: number;
  median_eur: number | null; p25_eur: number | null; p75_eur: number | null; min_eur: number | null; max_eur: number | null;
  kurz_czk: number | null; vzorky: PriceSample[]; fromCache: boolean;
};

const normQuery = (q: string) => q.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 80);

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function toStats(row: { dotaz: string; marketplace: string; vytvoreno: Date; celkem: number; pocet: number; median_eur: number | null; p25_eur: number | null; p75_eur: number | null; kurz_czk: number | null; vzorky_json: string }, fromCache: boolean): PriceStats {
  let vzorky: PriceSample[] = [];
  try { vzorky = JSON.parse(row.vzorky_json); } catch { vzorky = []; }
  const eur = vzorky.filter(v => v.currency === 'EUR').map(v => v.price);
  return {
    dotaz: row.dotaz, marketplace: row.marketplace, vytvoreno: row.vytvoreno.toISOString(), celkem: row.celkem, pocet: row.pocet,
    median_eur: row.median_eur, p25_eur: row.p25_eur, p75_eur: row.p75_eur,
    min_eur: eur.length ? Math.min(...eur) : null, max_eur: eur.length ? Math.max(...eur) : null,
    kurz_czk: row.kurz_czk, vzorky, fromCache,
  };
}

/** Inzerované ceny pro dotaz; z cache (≤ 24 h), nebo `refresh` = nový dotaz na eBay. */
export async function askingPrices(query: string, refresh = false): Promise<PriceStats> {
  const dotaz = normQuery(query);
  if (dotaz.length < 2) throw new Error('Zadejte značku nebo model (aspoň 2 znaky).');
  if (!refresh) {
    const cached = await prisma.marketPriceSnapshot.findFirst({
      where: { dotaz, marketplace: 'EBAY_DE', vytvoreno: { gte: new Date(Date.now() - CACHE_MS) } },
      orderBy: { vytvoreno: 'desc' },
    });
    if (cached) return toStats(cached, true);
  }

  const own = new Set((await prisma.zakazka.findMany({ where: { ebayItemId: { not: null } }, select: { ebayItemId: true } })).map(z => z.ebayItemId!));
  const { total, items } = await browseSearch(dotaz);
  const keep = items.filter((i: BrowseItem) =>
    i.price && Number(i.price.value) > 0 && !EXCLUDE.test(i.title)
    && !OWN_SELLERS.has((i.seller?.username || '').toLowerCase()) && !(i.legacyItemId && own.has(i.legacyItemId)));
  // Jeden obchodník s desítkami kusů by zkreslil medián → od každého prodejce nejvýš 3 inzeráty.
  const perSeller = new Map<string, number>();
  const capped = keep.filter(i => {
    const k = (i.seller?.username || i.itemId).toLowerCase();
    const n = (perSeller.get(k) ?? 0) + 1; perSeller.set(k, n); return n <= 3;
  });
  const vzorky: PriceSample[] = capped.map(i => ({
    title: i.title, price: Number(i.price!.value), currency: i.price!.currency, url: i.itemWebUrl,
    condition: i.condition || null, country: i.itemLocation?.country || null, seller: i.seller?.username || null,
  })).sort((a, b) => a.price - b.price);

  const eur = vzorky.filter(v => v.currency === 'EUR').map(v => v.price).sort((a, b) => a - b);
  const enough = eur.length >= 5;
  const median = enough ? quantile(eur, 0.5) : null;
  const iqr = eur.length >= 10;
  let kurz: number | null = null;
  try { kurz = await eurRate(); } catch { kurz = null; }

  const row = await prisma.marketPriceSnapshot.create({
    data: {
      dotaz, marketplace: 'EBAY_DE', celkem: total, pocet: eur.length,
      median_eur: median, p25_eur: iqr ? quantile(eur, 0.25) : null, p75_eur: iqr ? quantile(eur, 0.75) : null,
      kurz_czk: kurz, vzorky_json: JSON.stringify(vzorky.slice(0, 60)),
    },
  });
  // Úklid: snímky starší než 180 dní (historie stačí na půl roku).
  prisma.marketPriceSnapshot.deleteMany({ where: { vytvoreno: { lt: new Date(Date.now() - 180 * 86400_000) } } }).catch(() => {});
  return toStats(row, false);
}

/** Starší snímky téhož dotazu (vývoj mediánu v čase) — jen ty, kde medián existuje. */
export async function priceHistory(query: string) {
  const rows = await prisma.marketPriceSnapshot.findMany({
    where: { dotaz: normQuery(query), median_eur: { not: null } }, orderBy: { vytvoreno: 'asc' }, take: 30,
    select: { vytvoreno: true, median_eur: true, pocet: true },
  });
  return rows.map(r => ({ at: r.vytvoreno.toISOString(), median_eur: r.median_eur!, pocet: r.pocet }));
}
