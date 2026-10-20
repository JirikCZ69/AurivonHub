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
  cena_odhad: z.number().nullable().optional(),
  zaloha: z.number().nullable().optional(),
  cena_prace: z.number().nullable().optional(),
  naklady_ostatni: z.number().nullable().optional(),
  
  deadline: z.string().or(z.date()).nullable().optional(),
  prijato_datum: z.string().or(z.date()).nullable().optional(),
  dokonceno_datum: z.string().or(z.date()).nullable().optional(),
  predano_datum: z.string().or(z.date()).nullable().optional(),
  eshop_publikovano_kdy: z.string().or(z.date()).nullable().optional(),

  kalibr: z.string().nullable().optional(),
  material_pouzdra: z.string().nullable().optional(),

  eshop_popis_cs: z.string().nullable().optional(),
  eshop_cifernik_cs: z.string().nullable().optional(),
  eshop_velikost: z.string().nullable().optional(),
  aiListingText: z.string().nullable().optional(),
  listingStatus: z.string().optional(),
  ebayItemId: z.string().nullable().optional(),
  chrono24Id: z.string().nullable().optional(),
  instagramUrl: z.string().nullable().optional(),

  timegrapher_in: z.union([z.string(), TimegrapherSchema]).nullable().optional(),
  timegrapher_out: z.union([z.string(), TimegrapherSchema]).nullable().optional(),
}).passthrough(); // Allowing passthrough for booleans/other fields temporarily for backwards compatibility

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
