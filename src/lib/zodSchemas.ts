import { z } from 'zod';

export const TimegrapherSchema = z.record(z.string(), z.object({
  d: z.union([z.string(), z.number()]).optional(),
  a: z.union([z.string(), z.number()]).optional(),
  b: z.union([z.string(), z.number()]).optional()
}).optional());

/** Číslo z formuláře: prázdné → null, desetinná čárka povolena. */
const formNumber = z.preprocess(v => {
  if (v === undefined || v === null || v === '') return null;
  return typeof v === 'string' ? Number(v.replace(',', '.').replace(/\s/g, '')) : v;
}, z.number().min(0).nullable());
const optionalText = (max: number) => z.string().trim().max(max).transform(s => s || null).nullish();

export const PartCreateSchema = z.object({
  nazev: z.string().trim().min(1).max(200),
  kategorie: optionalText(100),
  lokace: optionalText(100),
  kompatibilita: optionalText(500),
  skladem: formNumber.pipe(z.number().int().nullable()),
  min_limit: formNumber.pipe(z.number().int().nullable()),
  nakupni_cena: formNumber,
  prodejni_cena: formNumber,
});

export const CustomerCreateSchema = z.object({ jmeno: z.string().trim().min(1).max(200), telefon: optionalText(50), email: optionalText(200) });

export const CmsUpdateSchema = z.object({
  id: z.coerce.number().int().positive(),
  sekce: z.string().trim().min(1).max(100).optional(),
  nadpis: z.string().max(500).nullable().optional(),
  obsah_text: z.string().max(50_000).nullable().optional(),
});

export const MarketItemsSchema = z.array(z.object({
  brand: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(200),
  reference: optionalText(100),
  caliber: optionalText(100),
  avg_price_czk: z.coerce.number().min(0),
  price_trend: z.coerce.number().default(0),
  data_source: z.string().max(100).default('Unknown'),
})).min(1).max(500);

export const OrderUpdateSchema = z.object({
  typ_zakazky: z.string().optional(),
  chybejici_dily: z.string().nullable().optional(),
  znacka: z.string().optional(),
  model: z.string().nullable().optional(),
  stav: z.string().optional(),
  diagnostika: z.string().nullable().optional(),
  cena_odhad: z.number().min(0).nullable().optional(),
  cena_prace: z.number().min(0).nullable().optional(),
  naklady_ostatni: z.number().min(0).nullable().optional(),
  nakupni_cena: z.number().min(0).nullable().optional(),
  prodano_kdy: z.string().or(z.date()).nullable().optional(),
  prodano_za: z.number().min(0).nullable().optional(),
  prodano_kanal: z.enum(['web', 'ebay', 'aukro', 'osobne', 'jine']).nullable().optional(),
  prodano_mena: z.enum(['CZK', 'EUR']).nullable().optional(),
  poplatky: z.number().min(0).nullable().optional(),

  deadline: z.string().or(z.date()).nullable().optional(),
  prijato_kdy: z.string().or(z.date()).optional(),
  dokonceno_kdy: z.string().or(z.date()).nullable().optional(),
  eshop_publikovano: z.boolean().optional(),
  eshop_publikovano_kdy: z.string().or(z.date()).nullable().optional(),
  eshop_vybrane: z.boolean().optional(),

  kalibr: z.string().nullable().optional(),
  material_pouzdra: z.string().nullable().optional(),
  serial_number: z.string().nullable().optional(),

  // Audit
  audit_vlasecnice: z.boolean().optional(),
  audit_vrypy: z.boolean().optional(),
  audit_cifernik: z.boolean().optional(),
  audit_sklo: z.boolean().optional(),
  audit_lumi: z.boolean().optional(),
  audit_jine: z.string().nullable().optional(),

  // Prislusenstvi
  prisl_tah: z.boolean().optional(),
  prisl_kuze: z.boolean().optional(),
  prisl_pryz: z.boolean().optional(),
  prisl_spona: z.boolean().optional(),
  prisl_box: z.boolean().optional(),
  prisl_papiry: z.boolean().optional(),
  prisl_nic: z.boolean().optional(),
  prisl_jine: z.string().nullable().optional(),

  // E-shop
  eshop_popis_cs: z.string().nullable().optional(),
  eshop_popis_en: z.string().nullable().optional(),
  eshop_cifernik_cs: z.string().nullable().optional(),
  eshop_cifernik_en: z.string().nullable().optional(),
  eshop_velikost: z.string().nullable().optional(),
  eshop_rok: z.string().max(40).nullable().optional(),
  eshop_kondice_cs: z.string().nullable().optional(),
  eshop_kondice_en: z.string().nullable().optional(),

  // AI & Channels
  aiListingText: z.string().nullable().optional(),
  listingStatus: z.string().optional(),
  ebayItemId: z.string().nullable().optional(),
  chrono24Id: z.string().nullable().optional(),
  instagramUrl: z.string().nullable().optional(),

  timegrapher_in: z.union([z.string(), TimegrapherSchema]).nullable().optional(),
  timegrapher_out: z.union([z.string(), TimegrapherSchema]).nullable().optional(),
}); // Bez .passthrough(): neznámá pole se zahodí, místo aby shodila Prisma update (HTTP 500).

export const PartSchema = z.object({
  nazev: z.string().min(1, 'Název je povinný'),
  kategorie: z.string().optional(),
  lokace: z.string().optional(),
  skladem: z.number().min(0, 'Skladem nemůže být záporné'),
  min_limit: z.number().min(0).optional(),
  nakupni_cena: z.number().min(0).nullable().optional(),
  prodejni_cena: z.number().min(0).nullable().optional(),
  kompatibilita: z.string().nullable().optional(),
});
