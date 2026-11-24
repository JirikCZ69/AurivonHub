import { z } from 'zod';

export const TimegrapherSchema = z.record(z.string(), z.object({
  d: z.union([z.string(), z.number()]).optional(),
  a: z.union([z.string(), z.number()]).optional(),
  b: z.union([z.string(), z.number()]).optional()
}).optional());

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
