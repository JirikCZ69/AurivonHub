/**
 * Inzerované ceny na eBay.de (Browse API) pro Profit AI — hledání i sledované modely (marketWatch.ts).
 *
 * Poctivě: jsou to ceny AKTIVNÍCH nabídek, ne prodejní ceny — prodejní data eBay zdarma nedává.
 * Vyřazuje se: quartz, díly / konvoluty / defektní kusy, vlastní inzeráty Aurivonu a inzeráty, kde hledané slovo
 * není celé v názvu („prim" ≠ „Zenith Prime"); od jednoho prodejce max. 3 kusy.
 * Statistika jen z pevných cen (aukce ukazují průběžný příhoz, ne konečnou cenu):
 * < 5 kusů → jen „málo dat", < 10 → rozpětí min–max, ≥ 10 → medián a kvartily.
 * Každý dotaz se drží 24 h v DB (MarketPriceSnapshot); vzorky inzerátů jen u posledního snímku (DB neroste).
 */
import prisma from '@/lib/prisma';
import { browseSearch, type BrowseItem } from '@/lib/ebay';
import { eurRate } from '@/lib/cnb';

const OWN_SELLERS = new Set(['aurivon_watch']);
const EXCLUDE = /\b(quartz|quarz|ersatzteil\w*|konvolut|defekt|bastler\w*|for parts|spare parts|parts only|nur geh(ä|ae)use|zifferblatt only|dial only|uhrwerk only|nur uhrwerk|wecker|tischuhr|wanduhr|standuhr|kaminuhr|taschenuhr|pocket watch|alarm clock|clock|budík)\b/i;
const CACHE_MS = 24 * 3600_000;

export type PriceSample = {
  title: string; price: number; currency: string; url: string; condition: string | null; country: string | null;
  seller?: string | null; ship?: number | null; auction?: boolean; image?: string | null;
};
export type PriceStats = {
  dotaz: string; marketplace: string; vytvoreno: string; celkem: number; pocet: number;
  median_eur: number | null; p25_eur: number | null; p75_eur: number | null; min_eur: number | null; max_eur: number | null;
  kurz_czk: number | null; vzorky: PriceSample[]; fromCache: boolean;
};

export const normQuery = (q: string) => q.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 80);
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Každé slovo dotazu musí být v názvu jako celé slovo (bez diakritiky). */
export function titleMatches(title: string, query: string) {
  const t = ` ${fold(title).replace(/[^a-z0-9]+/g, ' ')} `;
  return fold(query).split(/[^a-z0-9]+/).filter(Boolean).every(w => t.includes(` ${w} `));
}

// Samotný díl (číselník, pouzdro, strojek…) — název má slovo dílu, ale žádné slovo pro celé hodinky.
const PART_WORD = /\b(zifferblatt|dial|geh(ä|ae)use|case|uhrwerk|movement|werk|krone|crown|zeiger|hands|glas|crystal|armband|strap|lünette|bezel|rotor)\b/i;
const WATCH_WORD = /(uhr|watch|montre|orologio|hodinky|chronograph|automatic|automatik|handaufzug)/i;
export const isPartOnly = (title: string) => PART_WORD.test(title) && !WATCH_WORD.test(title);

/** Je inzerát použitelný pro dotaz? (celé hodinky, správný model, ne quartz / díly / konvolut) */
export const usableListing = (title: string, query: string) => !EXCLUDE.test(title) && !isPartOnly(title) && titleMatches(title, query);

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Ceny, ze kterých se počítá statistika: pevné ceny v EUR. */
export const statPrices = (vzorky: PriceSample[]) => vzorky.filter(v => v.currency === 'EUR' && !v.auction).map(v => v.price).sort((a, b) => a - b);

type SnapshotRow = { dotaz: string; marketplace: string; vytvoreno: Date; celkem: number; pocet: number; median_eur: number | null; p25_eur: number | null; p75_eur: number | null; kurz_czk: number | null; vzorky_json: string };

export function toStats(row: SnapshotRow, fromCache: boolean): PriceStats {
  let vzorky: PriceSample[] = [];
  try { vzorky = JSON.parse(row.vzorky_json); } catch { vzorky = []; }
  const eur = statPrices(vzorky);
  return {
    dotaz: row.dotaz, marketplace: row.marketplace, vytvoreno: row.vytvoreno.toISOString(), celkem: row.celkem, pocet: row.pocet,
    median_eur: row.median_eur, p25_eur: row.p25_eur, p75_eur: row.p75_eur,
    min_eur: eur.length ? eur[0] : null, max_eur: eur.length ? eur[eur.length - 1] : null,
    kurz_czk: row.kurz_czk, vzorky, fromCache,
  };
}

/** Poslední snímek dotazu (bez volání eBay), nebo null. */
export async function latestSnapshot(query: string) {
  const row = await prisma.marketPriceSnapshot.findFirst({ where: { dotaz: normQuery(query), marketplace: 'EBAY_DE' }, orderBy: { vytvoreno: 'desc' } });
  return row ? toStats(row, true) : null;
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
  const priceOf = (i: BrowseItem) => i.price ?? i.currentBidPrice;
  const keep = items.filter((i: BrowseItem) =>
    Number(priceOf(i)?.value) > 0 && usableListing(i.title, dotaz)
    && !OWN_SELLERS.has((i.seller?.username || '').toLowerCase()) && !(i.legacyItemId && own.has(i.legacyItemId)));
  // Jeden obchodník s desítkami kusů by zkreslil medián → od každého prodejce nejvýš 3 inzeráty.
  const perSeller = new Map<string, number>();
  const capped = keep.filter(i => {
    const k = (i.seller?.username || i.itemId).toLowerCase();
    const n = (perSeller.get(k) ?? 0) + 1; perSeller.set(k, n); return n <= 3;
  });
  const vzorky: PriceSample[] = capped.map(i => {
    const p = priceOf(i)!;
    const auction = !i.price && !!i.currentBidPrice || (!!i.buyingOptions?.includes('AUCTION') && !i.buyingOptions?.includes('FIXED_PRICE'));
    const ship = i.shippingOptions?.find(o => o.shippingCost?.currency === p.currency)?.shippingCost;
    return {
      title: i.title, price: Number(p.value), currency: p.currency, url: /^https:\/\/([\w-]+\.)*ebay\.[a-z.]+\//i.test(i.itemWebUrl || '') ? i.itemWebUrl : 'https://www.ebay.de/',
      condition: i.condition || null, country: i.itemLocation?.country || null, seller: i.seller?.username || null,
      ship: ship ? Number(ship.value) : null, auction, image: i.image?.imageUrl || null,
    };
  }).sort((a, b) => a.price - b.price);

  const eur = statPrices(vzorky);
  const median = eur.length >= 5 ? quantile(eur, 0.5) : null;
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
  // Starší snímky si nechají jen čísla (vývoj mediánu), vzorky se mažou; po 180 dnech pryč celé.
  prisma.marketPriceSnapshot.updateMany({ where: { dotaz, id: { not: row.id }, NOT: { vzorky_json: '[]' } }, data: { vzorky_json: '[]' } }).catch(() => {});
  prisma.marketPriceSnapshot.deleteMany({ where: { vytvoreno: { lt: new Date(Date.now() - 180 * 86400_000) } } }).catch(() => {});
  return toStats(row, false);
}

/** Starší snímky téhož dotazu (vývoj mediánu v čase) — jen ty, kde medián existuje. */
export async function priceHistory(query: string) {
  const rows = await prisma.marketPriceSnapshot.findMany({
    where: { dotaz: normQuery(query), median_eur: { not: null } }, orderBy: { vytvoreno: 'desc' }, take: 60, // nejnovějších 60
    select: { vytvoreno: true, median_eur: true, pocet: true },
  });
  return rows.reverse().map(r => ({ at: r.vytvoreno.toISOString(), median_eur: r.median_eur!, pocet: r.pocet }));
}
