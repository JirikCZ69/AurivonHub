/**
 * Watch Radar — převod surových dat ze zdrojů (Aukro, eBay) na jeden tvar (RadarVstup).
 * Čisté funkce bez sítě a DB → testy v tests/radar.test.ts.
 *
 * Zásady přesnosti:
 *  - stav a strojek se berou z parametrů zdroje; text (název, popis) jen tam, kde parametr chybí nebo mu odporuje,
 *  - quartz se vůbec neukládá (není pro dílnu), stejně tak dámské / dětské hodinky a příslušenství z Aukra,
 *  - cena „až k vám" = cena + nejlevnější doprava do ČR + poplatek kupujícího (+ 21 % DPH u zásilek mimo EU),
 *  - nic se nedopočítává odhadem, co zdroj neuvádí (neznámé poštovné zůstane null).
 */

export type Zdroj = 'AUKRO' | 'EBAY';
export type Format = 'AUKCE' | 'KUP_TED' | 'AUKCE_KUP_TED';
export type StavKod = 'NEFUNKCNI' | 'POSKOZENO' | 'POUZITE' | 'OPRAVENE' | 'ZANOVNI' | 'NOVE' | 'NEZNAMY';
export type Strojek = 'RUCNI' | 'AUTOMAT' | 'MECHANICKY' | 'QUARTZ' | 'NEZNAMY';
export type AukroSekce = 'hodinky' | 'starozitne';

/** Funkční stav (prodaný kus = cena po opravě, aktivní Kup teď = nabídková cena funkčního kusu). */
export const WORKING_STAV: readonly StavKod[] = ['POUZITE', 'OPRAVENE', 'ZANOVNI'];
/**
 * Stavy kandidátů k nákupu — JEDINÉ místo, kde se určuje, co radar oceňuje a ukazuje v záložce Kandidáti
 * (valuate, list, souhrn, ranní přehled, navržené značky, kontrola fotek, „Koupil jsem").
 * NEZNAMY = stav neuveden (časté u starožitností na Aukru): oceňuje se s nižší jistotou a poznámkou „ověř".
 */
export const CANDIDATE_STAV: readonly StavKod[] = ['NEFUNKCNI', 'NEZNAMY'];
export const isCandidateStav = (s: string): boolean => (CANDIDATE_STAV as readonly string[]).includes(s);

/** Jeden inzerát v jednotném tvaru (bez Kč — ty dopočítá `withCzk` podle kurzu). */
export type RadarVstup = {
  zdroj: Zdroj; externi_id: string; url: string; sekce: string; nazev: string; kategorie: string | null;
  prodejce: string | null; prodejce_hodnoceni: number | null; prodejce_pozitivni: number | null; zeme: string | null;
  format: Format; stav_zbozi: string | null; stav_kod: StavKod; znacka_zdroj: string | null; strojek: Strojek;
  mena: 'CZK' | 'EUR'; cena: number; cena_kup_ted: number | null; postovne: number | null;
  poplatek_kupujici: number | null; dovoz_dph: boolean;
  prihazujici: number | null; sledujici: number | null; zacatek: Date | null; konec: Date | null; fotky: string[];
};

// ── Text ───────────────────────────────────────────────────────────────

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Nefunkční: výslovná slova; „nejde", „nechodí" i s negací. Pozor na „funkční" ⊂ „nefunkční" — řeší \b.
// „stojí" / „steht" ani „as is" se schválně nepoužívají: „stojí za to", „steht zum Verkauf", „sold as is" u funkčních kusů.
// „nejde o novou věc", „nejde vidět" nejsou nefunkčnost (nález 2026-12-15).
const NONWORKING = /\b(nefunkcn\w*|nefunguj\w*|nejde(?! o\b| jen\b| videt\b| poznat\b| rict\b| zjistit\b| vyfotit\b)|nechodi|nebezi|zastavuje se|na dily|na nahradni dily|na nd|na diely|na nahradne diely|nejdu|nechodia|na opravu|k oprave|k renovaci|na renovaci|defektn\w*|vadn\w*|porouchan\w*|poskozeny strojek|nenatahuje|nenatahne|zaseknut\w*|zasekl\w*|for parts|not working|non working|spares or repair|spares repair|defective|broken|needs repair|needs service|stopped|not running|for repair|defekt\w*|bastler\w*|ersatzteil\w*|reparaturbedurftig|lauft nicht|nicht funktionsfahig|ohne funktion)\b/;
const UNTESTED = /\b(funkcnost neznama|neznama funkcnost|netestovan\w*|nevyzkousen\w*|nevim zda|nevim jestli|nezkousen\w*|untested|not tested|ungetestet|ungepruft|nicht getestet)\b/;
const WORKING = /\b(funkcni|funkcne|funguje|funguju|jde presne|jde dobre|ide presne|chodi|chodia|bezi|plne funkcni|plne funkcne|plno funkcne|v chodu|working|runs|running|keeps time|funktionsfahig|lauft)\b/;
const SERVICED = /\b(po servisu|po celkovem servisu|po generalni oprave|po generalce|servisovan\w*|vycisten\w* a namazan\w*|po vycisteni|po cisteni a mazani|serviced|fully serviced|recently serviced|revidiert|revision|gewartet)\b/;

/**
 * Stav podle textu: null = text nic jednoznačného neříká.
 * Pořadí: nefunkčnost (prodejci píšou „chodí, ale…") > netestováno (= nevíme) > po servisu > funkční.
 */
export function conditionFromText(text: string): StavKod | null {
  const t = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  if (NONWORKING.test(t)) return 'NEFUNKCNI';
  if (UNTESTED.test(t)) return null;
  if (SERVICED.test(t)) return 'OPRAVENE';
  if (WORKING.test(t)) return 'POUZITE';
  return null;
}

// Kinetic / autoquartz má rotor, ale je to quartz → kontroluje se jako první. „kremenn" (křemenné), ne „krem" (krémový ciferník).
const QUARTZ_HYBRID = /\b(kinetic|auto ?quartz|autoquarz|spring ?drive)\b/;
const QUARTZ = /\b(quartz\w*|quarz\w*|kvarc\w*|kremenn\w*|bateri\w*|battery|batterie|lcd|digital\w*|digitalni|solar\w*|eco drive|radio controlled|radiem rizen\w*|rizen\w* radiem|funkuhr|dcf ?77|smart ?watch|chytre hodinky)\b/;
const AUTOMAT = /\b(automat\w*|automatic|automatik|self ?winding|selbstaufzug|samonatahov\w*)\b/;
const MANUAL = /\b(rucni natah\w*|mechanick\w* natah|natahovac\w*|hand ?wound|hand ?winding|manual wind\w*|handaufzug)\b/;

/** Strojek z krátkého textu (název inzerátu): co prodejce napíše do názvu, to obvykle platí. */
export function movementFromText(text: string): Strojek | null {
  const t = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  if (QUARTZ_HYBRID.test(t)) return 'QUARTZ';
  if (AUTOMAT.test(t)) return 'AUTOMAT';
  if (MANUAL.test(t)) return 'RUCNI';
  if (QUARTZ.test(t)) return 'QUARTZ';
  return null;
}

// Popis je delší a volnější („automatické nastavení času", „nepotřebuje baterii") → přísnější pravidla.
const DESC_QUARTZ = /\b(quartz|quarz|kvarc\w*|kremenn\w*|na bateri\w*|bateriov\w*|vymen\w* bateri\w*|nova baterie|battery|batterie|radiem rizen\w*|rizen\w* radiem|radio controlled|funkuhr|dcf ?77|lcd|digitaln\w*|solar\w*|eco drive|kinetic|smart ?watch)\b/;
const DESC_NOT_QUARTZ = /\b(nepotrebuj\w* bateri\w*|bez bateri\w*|no battery|keine batterie|ohne batterie)\b/;
const DESC_AUTOMAT = /\b(automaticky natah|automatickym natahem|automatic|automatik|self ?winding|selbstaufzug|samonatahov\w*|automat s|strojek automat\w*|kalibr automat\w*)\b/;

/** Strojek z popisu: znaky quartz mají přednost (popis quartz hodinek často obsahuje „automatické…"). */
export function movementFromDescription(text: string): Strojek | null {
  const t = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  if (QUARTZ_HYBRID.test(t)) return 'QUARTZ';
  if (DESC_QUARTZ.test(t) && !DESC_NOT_QUARTZ.test(t)) return 'QUARTZ';
  if (DESC_AUTOMAT.test(t)) return 'AUTOMAT';
  if (MANUAL.test(t)) return 'RUCNI';
  return null;
}

/**
 * Módní značky, které jsou prakticky jen quartz (a pro dílnu bez ceny). Projdou jen s výslovným
 * „automatic / mechanické" v názvu. Timex, Citizen, Orient, Seiko apod. tu schválně nejsou (mají staré mechaniky).
 */
const FASHION_BRANDS = /\b(casio|g ?shock|swatch|fossil|diesel|tommy hilfiger|michael kors|guess|emporio armani|armani|hugo boss|boss|calvin klein|dkny|lacoste|daniel wellington|police|adidas|puma|esprit|skagen|garmin|apple watch|samsung|xiaomi|huawei|amazfit|holzkern|s oliver|s\.oliver|nautica|ice watch|paul hewitt|cluse|mvmt|olivia burton|lorus|q q|qq)\b/;
const EXPLICIT_MECH = /\b(automat\w*|automatic|automatik|mechanick\w*|mechanical|mechanisch|rucni natah\w*|handaufzug|hand ?wound)\b/;
export function isFashionQuartz(brand: string | null | undefined, title: string) {
  const t = ` ${fold(`${brand ?? ''} ${title}`).replace(/[^a-z0-9.]+/g, ' ')} `;
  return FASHION_BRANDS.test(t) && !EXPLICIT_MECH.test(` ${fold(title).replace(/[^a-z0-9]+/g, ' ')} `);
}

// ── Aukro ──────────────────────────────────────────────────────────────

type Money = { amount?: number; currency?: string } | null | undefined;
// Výpis posílá attributeValueId (číslo), detail attributeKey (text) — valueId() sjednotí obojí.
type AukroAttr = { attributeId?: number; attributeName?: string; attributeValue?: string; attributeValueId?: number; attributeKey?: string };
export type AukroSearchItem = {
  itemId: number; itemName: string; seoUrl?: string;
  categoryPath?: { id: number; name: string; seoUrl?: string }[];
  startingTime?: string; endingTime?: string;
  auction?: boolean; buyNowActive?: boolean; buyNowPrice?: Money; price?: Money; priceWithShipping?: Money;
  attributes?: AukroAttr[]; titleImageUrl?: string; buyersCountRelative?: number; watchersCount?: number;
  itemState?: string; sellerLogin?: string;
  seller?: { showName?: string; rating?: number; positiveFeedbackPercentage?: number; feedbackUniqueUserCount?: number; registrationDomain?: string };
};
export type AukroFeeInfo = { chargeOnDealRatePercents?: number; actualFixedPrice?: Money; actualPriceLimit?: Money };
export type AukroDetail = {
  itemId?: number; id?: number; name?: string; state?: string; itemType?: string; itemArchived?: boolean;
  soldQuantity?: number; startingQuantity?: number; quantity?: number; biddersCount?: number; watchingUserCount?: number;
  price?: Money; buyNowPrice?: Money; buyNowActive?: boolean; startingTime?: string; endingTime?: string;
  descriptionStripped?: string; attributes?: AukroAttr[];
  images?: { medium?: { url?: string; position?: number }[]; large?: { url?: string; position?: number }[]; original?: { url?: string; position?: number }[]; small?: { url?: string; position?: number }[] };
  shippingOptions?: { firstPackagePrice?: Money; personalPickup?: boolean; freeOfCharge?: boolean }[];
  buyerProtectionFeeInfo?: AukroFeeInfo;
  seller?: { showName?: string; rating?: number; positiveFeedbackPercentage?: number; feedbackUniqueUserCount?: number; registrationDomain?: string } | string;
  itemLocation?: { countryCode?: string } | string;
};

/** Kategorie z výpisu „Hodinky", které radar bere: pánské, unisex, ostatní (dámské / dětské / příslušenství ne). */
const AUKRO_WATCH_CATS = new Set([90721, 90722, 90725]);
/** Starožitné náramkové hodinky. */
const AUKRO_ANTIQUE_CAT = 47081;

const AUKRO_COND: Record<number, StavKod> = { 1: 'NOVE', 3: 'NOVE', 6: 'ZANOVNI', 2: 'POUZITE', 5: 'OPRAVENE', 14: 'POSKOZENO', 4: 'NEFUNKCNI' };
// Strojek: výpis „Hodinky" = parametr 2, starožitnosti = parametr 19.
const AUKRO_MOVE: Record<string, Strojek> = { '2:4': 'AUTOMAT', '2:1': 'RUCNI', '2:3': 'QUARTZ', '19:1': 'RUCNI', '19:2': 'AUTOMAT', '19:3': 'QUARTZ' };
const IGNORED_BRANDS = /^(ostatni|ostatní|quartz|automatic|jiná|jina|neuvedeno)$/i;

const attr = (a: AukroAttr[] | undefined, id: number) => a?.find(x => x.attributeId === id);
const valueId = (x: AukroAttr | undefined) => (x?.attributeValueId ?? (x?.attributeKey != null && /^\d+$/.test(x.attributeKey) ? Number(x.attributeKey) : undefined));
const num = (m: Money) => (m && typeof m.amount === 'number' && Number.isFinite(m.amount) ? m.amount : null);
const date = (s: string | undefined | null) => { if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d; };

/**
 * Stav zboží u Aukra. Parametr prodejce má přednost, ale:
 *  - „Použité"/„Zánovní"/„Poškozeno" + text říká, že nejde → NEFUNKCNI (prodejci stav často nevyplní přesně),
 *  - bez parametru (starožitnosti) rozhoduje text, jinak NEZNAMY.
 * Název má přednost před popisem: „PRIM Sport II – FUNKČNÍ" s popisem „vhodné do sbírky nebo na renovaci" je funkční
 * (nález 2026-12-15: 180 takových kusů se počítalo jako nefunkční a kazily srovnávací ceny). Popis rozhoduje jen,
 * když název o funkčnosti nic neříká.
 */
export function aukroCondition(attrs: AukroAttr[] | undefined, title: string, description = ''): { kod: StavKod; raw: string | null } {
  const a = attr(attrs, 48);
  const v = valueId(a);
  const fromAttr = v != null ? AUKRO_COND[v] : undefined;
  const fromTitle = conditionFromText(title);
  const fromDesc = description ? conditionFromText(`${title} ${description}`) : null;
  // „funkční" v názvu + „po servisu" v popisu = opravené.
  const fromText = fromTitle === 'POUZITE' && fromDesc === 'OPRAVENE' ? 'OPRAVENE' : (fromTitle ?? fromDesc);
  if (fromAttr === 'NEFUNKCNI' || fromAttr === 'NOVE') return { kod: fromAttr, raw: a?.attributeValue ?? null };
  if (fromAttr && fromText === 'NEFUNKCNI') return { kod: 'NEFUNKCNI', raw: a?.attributeValue ?? null };
  if (fromAttr === 'POUZITE' && fromText === 'OPRAVENE') return { kod: 'OPRAVENE', raw: a?.attributeValue ?? null };
  if (fromAttr) return { kod: fromAttr, raw: a?.attributeValue ?? null };
  return { kod: fromText ?? 'NEZNAMY', raw: null };
}

/** Strojek: parametr prodejce > název > popis (popis jen přísnějšími pravidly, viz movementFromDescription). */
/** Uložený text stavu (stav_zbozi) → číslo parametru Aukra; pro přepočet stavu už uložených nabídek. */
const AUKRO_COND_NAME: Record<string, number> = { 'nové': 1, 'použité': 2, 'nefunkční / na díly': 4, 'opravené': 5, 'zánovní': 6, 'poškozeno': 14 };
export function aukroConditionStored(stavZbozi: string | null, title: string, description?: string | null) {
  const id = stavZbozi ? AUKRO_COND_NAME[stavZbozi.trim().toLowerCase()] : undefined;
  return aukroCondition(id != null ? [{ attributeId: 48, attributeValueId: id, attributeValue: stavZbozi! }] : [], title, description ?? '').kod;
}

export function aukroMovement(attrs: AukroAttr[] | undefined, title: string, description = ''): Strojek {
  for (const id of [2, 19]) {
    const a = attr(attrs, id);
    const v = valueId(a);
    const m = v != null ? AUKRO_MOVE[`${id}:${v}`] : undefined;
    if (m) {
      // Parametr „ruční nátah" + v názvu automat → věřit názvu (u starožitností prodejci vybírají „mechanický nátah" obecně).
      if (m === 'RUCNI' && movementFromText(title) === 'AUTOMAT') return 'AUTOMAT';
      return m;
    }
  }
  return movementFromText(title) ?? (description ? movementFromDescription(description) : null) ?? 'NEZNAMY';
}

export function aukroBrand(attrs: AukroAttr[] | undefined): string | null {
  const v = (attr(attrs, 1534) ?? attr(attrs, 604))?.attributeValue?.trim();
  return v && !IGNORED_BRANDS.test(v) ? v : null;
}

export function aukroFormat(it: { auction?: boolean; buyNowActive?: boolean; itemType?: string }): Format {
  const auction = it.auction ?? (it.itemType ? it.itemType === 'BIDDING' : false);
  if (auction && it.buyNowActive) return 'AUKCE_KUP_TED';
  return auction ? 'AUKCE' : 'KUP_TED';
}

/**
 * Aukro služby (poplatek kupujícího) z parametrů, které Aukro posílá u každé nabídky:
 * {chargeOnDealRatePercents: 5, actualFixedPrice: 5 Kč, actualPriceLimit: 500 Kč}.
 * Výklad: pevná částka + procento z ceny, nejvýš limit. Přesný vzorec Aukro veřejně neuvádí → v UI jako „odhad".
 */
export const AUKRO_FEE_DEFAULT: Required<Pick<AukroFeeInfo, 'chargeOnDealRatePercents'>> & { fixed: number; limit: number } = { chargeOnDealRatePercents: 5, fixed: 5, limit: 500 };
export function aukroBuyerFee(priceCzk: number, info?: AukroFeeInfo | null): number {
  const pct = info?.chargeOnDealRatePercents ?? AUKRO_FEE_DEFAULT.chargeOnDealRatePercents;
  const fixed = num(info?.actualFixedPrice) ?? AUKRO_FEE_DEFAULT.fixed;
  const limit = num(info?.actualPriceLimit) ?? AUKRO_FEE_DEFAULT.limit;
  return Math.round(Math.min(limit, fixed + (priceCzk * pct) / 100) * 100) / 100;
}

export type AukroSkip = 'quartz' | 'kategorie' | 'cena';

/** Položka z výpisu Aukra → RadarVstup, nebo důvod, proč se neukládá. */
export function fromAukroSearch(it: AukroSearchItem, sekce: AukroSekce): RadarVstup | { skip: AukroSkip } {
  const cats = (it.categoryPath ?? []).map(c => c.id);
  if (sekce === 'hodinky' && !cats.some(c => AUKRO_WATCH_CATS.has(c))) return { skip: 'kategorie' };
  if (sekce === 'starozitne' && cats.length && !cats.includes(AUKRO_ANTIQUE_CAT)) return { skip: 'kategorie' };
  const text = it.itemName || '';
  const strojek = aukroMovement(it.attributes, text);
  if (strojek === 'QUARTZ' || isFashionQuartz(aukroBrand(it.attributes), text)) return { skip: 'quartz' };
  const cena = num(it.price);
  if (cena == null || cena < 0) return { skip: 'cena' };
  const withShip = num(it.priceWithShipping);
  const cond = aukroCondition(it.attributes, text);
  const format = aukroFormat(it);
  const bn = it.buyNowActive ? num(it.buyNowPrice) : null;
  return {
    zdroj: 'AUKRO', externi_id: String(it.itemId), url: aukroUrl(it.itemId, it.seoUrl), sekce,
    nazev: text.slice(0, 300), kategorie: it.categoryPath?.at(-1)?.name ?? null,
    prodejce: it.seller?.showName ?? it.sellerLogin ?? null,
    prodejce_hodnoceni: it.seller?.feedbackUniqueUserCount ?? it.seller?.rating ?? null,
    prodejce_pozitivni: it.seller?.positiveFeedbackPercentage ?? null,
    zeme: it.seller?.registrationDomain ?? null,
    format, stav_zbozi: cond.raw, stav_kod: cond.kod, znacka_zdroj: aukroBrand(it.attributes), strojek,
    mena: 'CZK', cena, cena_kup_ted: bn && bn > 0 ? bn : null,
    postovne: withShip != null && withShip >= cena ? Math.round((withShip - cena) * 100) / 100 : null,
    poplatek_kupujici: aukroBuyerFee(format === 'KUP_TED' && bn ? bn : cena),
    dovoz_dph: false,
    prihazujici: format === 'KUP_TED' ? null : (it.buyersCountRelative ?? null),
    sledujici: it.watchersCount ?? null,
    zacatek: date(it.startingTime), konec: date(it.endingTime),
    fotky: it.titleImageUrl && /^https:\/\/[\w.-]*aukro\.cz\//.test(it.titleImageUrl) ? [it.titleImageUrl] : [],
  };
}

export function aukroUrl(id: number | string, seo?: string | null) {
  const slug = (seo || 'nabidka').replace(/[^a-z0-9-]/gi, '').slice(0, 120) || 'nabidka';
  return `https://aukro.cz/${slug}-${encodeURIComponent(String(id))}`;
}

/** Fotky z detailu (největší dostupná velikost, v pořadí prodejce; jen z CDN Aukra). */
export function aukroImages(d: AukroDetail): string[] {
  const sets = d.images ?? {};
  const best = sets.large?.length ? sets.large : sets.original?.length ? sets.original : sets.medium?.length ? sets.medium : sets.small ?? [];
  return [...best].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(i => i.url || '')
    .filter(u => /^https:\/\/[\w.-]*aukro\.cz\//.test(u)).slice(0, 24);
}

/** Výsledek ukončené nabídky z detailu Aukra. */
export type AukroOutcome =
  | { stav: 'AKTIVNI'; konec: Date | null }
  | { stav: 'PRODANO'; cena: number; ks: number }
  | { stav: 'NEPRODANO' }
  | { stav: 'ZMIZELO' };

export function aukroOutcome(d: AukroDetail | null): AukroOutcome {
  if (!d) return { stav: 'ZMIZELO' };
  if (d.state === 'ACTIVE') return { stav: 'AKTIVNI', konec: date(d.endingTime) };
  if (d.state !== 'ENDED') return { stav: 'ZMIZELO' }; // zrušená / zablokovaná nabídka
  const ks = d.soldQuantity ?? 0;
  if (ks <= 0) return { stav: 'NEPRODANO' };
  // Aukce: price = konečný příhoz. Kup teď: price = cena Kup teď (u prodeje „Kup teď" v aukci taktéž).
  const cena = num(d.price) ?? num(d.buyNowPrice);
  return cena != null && cena > 0 ? { stav: 'PRODANO', cena, ks } : { stav: 'NEPRODANO' };
}

/** Nejlevnější doprava do ČR z detailu (osobní převzetí se nepočítá). */
export function aukroShipping(d: AukroDetail): number | null {
  const prices = (d.shippingOptions ?? []).filter(o => !o.personalPickup).map(o => (o.freeOfCharge ? 0 : num(o.firstPackagePrice))).filter((x): x is number => x != null && x >= 0);
  return prices.length ? Math.min(...prices) : null;
}

// ── eBay ───────────────────────────────────────────────────────────────

const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
export const isEu = (country: string | null | undefined) => !!country && EU.has(country.toUpperCase());
/** DPH při dovozu do ČR. U zásilek do 150 € ji eBay vybírá rovnou při platbě (IOSS), clo se neplatí. */
export const IMPORT_VAT = 0.21;

type EbayMoney = { value?: string; currency?: string } | undefined;
export type EbayItem = {
  itemId: string; legacyItemId?: string; title: string; itemWebUrl: string;
  price?: EbayMoney; currentBidPrice?: EbayMoney; bidCount?: number; buyingOptions?: string[];
  condition?: string; conditionId?: string;
  seller?: { username?: string; feedbackScore?: number; feedbackPercentage?: string };
  itemLocation?: { country?: string };
  shippingOptions?: { shippingCostType?: string; shippingCost?: EbayMoney }[];
  image?: { imageUrl?: string }; additionalImages?: { imageUrl?: string }[];
  itemEndDate?: string; itemCreationDate?: string; shortDescription?: string;
};

const EBAY_COND: Record<string, StavKod> = { '1000': 'NOVE', '1500': 'NOVE', '1750': 'NOVE', '2000': 'OPRAVENE', '2010': 'OPRAVENE', '2020': 'OPRAVENE', '2030': 'OPRAVENE', '2500': 'OPRAVENE', '2750': 'ZANOVNI', '2990': 'POUZITE', '3000': 'POUZITE', '3010': 'POUZITE', '4000': 'POUZITE', '5000': 'POUZITE', '6000': 'POUZITE', '7000': 'NEFUNKCNI' };
const eur = (m: EbayMoney) => (m?.currency === 'EUR' && m.value != null && Number.isFinite(Number(m.value)) ? Number(m.value) : null);

export type EbaySkip = 'quartz' | 'mena' | 'doprava';

export function fromEbay(it: EbayItem, marketplace = 'EBAY_DE'): RadarVstup | { skip: EbaySkip } {
  const text = `${it.title} ${it.shortDescription ?? ''}`;
  const strojek = movementFromText(text) ?? 'NEZNAMY';
  if (strojek === 'QUARTZ') return { skip: 'quartz' };
  const opts = it.buyingOptions ?? [];
  const auction = opts.includes('AUCTION');
  const fixed = opts.includes('FIXED_PRICE');
  const format: Format = auction && fixed ? 'AUKCE_KUP_TED' : auction ? 'AUKCE' : 'KUP_TED';
  const cena = auction ? (eur(it.currentBidPrice) ?? eur(it.price)) : eur(it.price);
  if (cena == null) return { skip: 'mena' };
  // Poštovné do ČR: FIXED = známá částka; CALCULATED bez částky = neznámé. Prodejce, který do ČR neposílá, eBay nevrátí (filtr deliveryCountry).
  const ship = it.shippingOptions?.map(o => eur(o.shippingCost)).filter((x): x is number => x != null);
  const zeme = it.itemLocation?.country?.toUpperCase() ?? null;
  const pct = it.seller?.feedbackPercentage != null ? Number(it.seller.feedbackPercentage) / 100 : null;
  const textCond = conditionFromText(text);
  const fromId = it.conditionId ? EBAY_COND[it.conditionId] : undefined;
  const stav_kod: StavKod = fromId === 'NEFUNKCNI' ? 'NEFUNKCNI' : textCond === 'NEFUNKCNI' && fromId ? 'NEFUNKCNI' : (fromId ?? textCond ?? 'NEZNAMY');
  const imgs = [it.image?.imageUrl, ...(it.additionalImages ?? []).map(i => i.imageUrl)].filter((u): u is string => !!u && /^https:\/\/i\.ebayimg\.com\//.test(u));
  return {
    zdroj: 'EBAY', externi_id: it.legacyItemId || it.itemId,
    url: /^https:\/\/([\w-]+\.)*ebay\.[a-z.]+\//i.test(it.itemWebUrl || '') ? it.itemWebUrl.split('?')[0] : `https://www.ebay.de/itm/${encodeURIComponent(it.legacyItemId || it.itemId)}`,
    sekce: marketplace, nazev: it.title.slice(0, 300), kategorie: null,
    prodejce: it.seller?.username ?? null, prodejce_hodnoceni: it.seller?.feedbackScore ?? null,
    prodejce_pozitivni: pct != null && Number.isFinite(pct) ? pct : null, zeme,
    format, stav_zbozi: it.condition ?? null, stav_kod, znacka_zdroj: null, strojek,
    mena: 'EUR', cena, cena_kup_ted: auction && fixed ? eur(it.price) : null,
    postovne: ship?.length ? Math.min(...ship) : null,
    poplatek_kupujici: null, dovoz_dph: !isEu(zeme),
    prihazujici: auction ? (it.bidCount ?? null) : null, sledujici: null,
    zacatek: date(it.itemCreationDate), konec: date(it.itemEndDate), fotky: imgs.slice(0, 12),
  };
}

// ── Kč a cena až k vám ─────────────────────────────────────────────────

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Cena v Kč a celková cena až k vám (null, když chybí kurz u EUR). */
export function withCzk(v: RadarVstup, kurz: number | null) {
  const k = v.mena === 'CZK' ? 1 : kurz;
  if (!k) return { kurz_czk: null, cena_czk: null as number | null, celkem_czk: null as number | null };
  const base = v.format === 'KUP_TED' && v.cena_kup_ted ? v.cena_kup_ted : v.cena;
  const goods = (base + (v.postovne ?? 0)) * (v.dovoz_dph ? 1 + IMPORT_VAT : 1) * k;
  return {
    kurz_czk: v.mena === 'CZK' ? null : k,
    cena_czk: r2(v.cena * k),
    // Bez známého poštovného se celková cena neuvádí jako jistá — zůstane jen cena zboží (UI ukáže „+ doprava ?").
    celkem_czk: r2(goods + (v.poplatek_kupujici ?? 0)),
  };
}
