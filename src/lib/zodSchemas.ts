import { z } from 'zod';

/** Nejvyšší částka, jakou Hub přijme (Kč i EUR). Vyšší číslo je překlep nebo útok. */
export const MAX_MONEY = 10_000_000;
export const MAX_PIECES = 100_000;

/** Hodnota z vibrografu: prázdno, nebo číslo v rozumných mezích (chod smí být záporný, hodinky se předcházejí i zpožďují). */
const reading = (min: number, max: number) => z.union([z.string().max(20), z.number()]).refine(v => {
  if (v === '') return true;
  const n = typeof v === 'number' ? v : Number(v.replace(',', '.').replace(/[−–]/g, '-').trim());
  return Number.isFinite(n) && n >= min && n <= max;
}, 'neplatná naměřená hodnota').nullish();

export const TimegrapherSchema = z.record(z.string().min(1).max(16).regex(/^[\p{L}\p{N} _+.-]+$/u), z.object({
  d: reading(-9999, 9999), a: reading(0, 500), b: reading(-100, 100),
}).nullish()).refine(o => Object.keys(o).length <= 16, 'příliš mnoho poloh')
  .refine(o => !Object.keys(o).some(k => ['__proto__', 'constructor', 'prototype'].includes(k.toLowerCase())), 'neplatná poloha');

/** Měření z formuláře: objekt, nebo tentýž objekt jako JSON text. Ukládá se vždy JSON text. */
const timegrapherJson = z.preprocess(v => {
  if (v === '') return null;
  if (typeof v !== 'string') return v;
  if (v.length > 5000) return false;
  try { return JSON.parse(v); } catch { return false; }
}, TimegrapherSchema.nullish()).transform(v => (v ? JSON.stringify(v) : v));

const DAY = 86_400_000;
/** Datum od roku `minYear` do `maxDays` dní od dneška. Neexistující den (31. 2.) ani roky 1900 a 9999 neprojdou. */
export function parseDateInRange(v: unknown, maxDays: number, minYear = 2000): Date | null {
  const text = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : typeof v === 'string' && v.length <= 40 ? v.trim() : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(text);
  if (!m) return null;
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (day.getUTCDate() !== +m[3] || day.getUTCMonth() !== +m[2] - 1) return null;
  const d = new Date(text);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < minYear || d.getTime() > Date.now() + maxDays * DAY) return null;
  return d;
}
const dateIn = (maxDays: number) => z.preprocess(v => (v === '' ? null : v), z.union([z.string(), z.date()]).nullish()
  .transform((v, ctx) => {
    if (v === null || v === undefined) return v;
    const d = parseDateInRange(v, maxDays);
    if (!d) { ctx.addIssue({ code: 'custom', message: 'datum je neplatné nebo mimo povolený rozsah' }); return z.NEVER; }
    return d;
  }));

/** Číslo z formuláře: prázdné → null, desetinná čárka povolena. „1e308“, „0x10“ ani „Infinity“ neprojde. */
const formNumber = z.preprocess(v => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
  if (typeof v === 'string') {
    const t = v.replace(/\s/g, '').replace(',', '.');
    return t.length <= 20 && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : v;
  }
  return v;
}, z.number().min(0).max(MAX_MONEY).nullable());
const money = z.number().min(0).max(MAX_MONEY).nullish();
const text = (max: number) => z.string().max(max).nullish();
const optionalText = (max: number) => z.string().trim().max(max).transform(s => s || null).nullish();

export const PartCreateSchema = z.object({
  nazev: z.string().trim().min(1).max(200),
  kategorie: optionalText(100),
  lokace: optionalText(100),
  kompatibilita: optionalText(500),
  skladem: formNumber.pipe(z.number().int().max(MAX_PIECES).nullable()),
  min_limit: formNumber.pipe(z.number().int().max(MAX_PIECES).nullable()),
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
  avg_price_czk: z.coerce.number().min(0).max(MAX_MONEY),
  price_trend: z.coerce.number().min(-1000).max(1000).default(0),
  data_source: z.string().max(100).default('Unknown'),
})).min(1).max(500);

export const OrderUpdateSchema = z.object({
  typ_zakazky: z.enum(['Oprava', 'Flip']).optional(),
  chybejici_dily: text(2000),
  znacka: z.string().trim().min(1).max(200).optional(),
  model: text(200),
  stav: z.string().max(50).optional(),
  diagnostika: text(10000),
  cena_odhad: money,
  cena_prace: money,
  naklady_ostatni: money,
  nakupni_cena: money,
  prodano_kdy: dateIn(1),
  prodano_za: money,
  prodano_kanal: z.enum(['web', 'ebay', 'aukro', 'osobne', 'jine']).nullable().optional(),
  prodano_mena: z.enum(['CZK', 'EUR']).nullable().optional(),
  poplatky: money,

  deadline: dateIn(1825),
  prijato_kdy: dateIn(365),
  dokonceno_kdy: dateIn(1),
  eshop_publikovano: z.boolean().optional(),
  eshop_publikovano_kdy: dateIn(1),
  eshop_vybrane: z.boolean().optional(),

  kalibr: text(200),
  material_pouzdra: text(200),
  serial_number: text(200),

  // Audit
  audit_vlasecnice: z.boolean().optional(),
  audit_vrypy: z.boolean().optional(),
  audit_cifernik: z.boolean().optional(),
  audit_sklo: z.boolean().optional(),
  audit_lumi: z.boolean().optional(),
  audit_jine: text(2000),

  // Prislusenstvi
  prisl_tah: z.boolean().optional(),
  prisl_kuze: z.boolean().optional(),
  prisl_pryz: z.boolean().optional(),
  prisl_spona: z.boolean().optional(),
  prisl_box: z.boolean().optional(),
  prisl_papiry: z.boolean().optional(),
  prisl_nic: z.boolean().optional(),
  prisl_jine: text(2000),

  // E-shop
  eshop_popis_cs: text(10000),
  eshop_popis_en: text(10000),
  eshop_cifernik_cs: text(2000),
  eshop_cifernik_en: text(2000),
  eshop_velikost: text(200),
  eshop_rok: z.string().max(40).nullable().optional(),
  eshop_kondice_cs: text(2000),
  eshop_kondice_en: text(2000),

  // AI & Channels
  aiListingText: text(20000),
  ebayItemId: z.string().trim().regex(/^\d{9,15}$/).nullish(),
  instagramUrl: z.string().trim().max(300).regex(/^https:\/\/(www\.)?instagram\.com\/[\w./?=&%-]*$/).nullish(),

  timegrapher_in: timegrapherJson,
  timegrapher_out: timegrapherJson,
}); // Bez .passthrough(): neznámá pole se zahodí, místo aby shodila Prisma update (HTTP 500).

/** Nová zakázka: stejné meze jako úprava + zákazník. Pole navíc (id, trackingToken, role…) se zahodí. */
export const OrderCreateSchema = z.object({
  ...OrderUpdateSchema.shape,
  znacka: z.string().trim().min(1).max(200),
  stav: z.unknown().optional(),
  cena_odhad: formNumber, cena_prace: formNumber, naklady_ostatni: formNumber,
  zakaznik_id: z.unknown().optional(),
  zakaznik_jmeno: optionalText(200), zakaznik_email: optionalText(200), zakaznik_telefon: optionalText(50), zakaznik_ig: optionalText(100),
});

const LABELS: Record<string, string> = {
  znacka: 'Značka', model: 'Model', typ_zakazky: 'Typ zakázky', stav: 'Stav', diagnostika: 'Diagnostika', cena_odhad: 'Odhad ceny / prodejní cena',
  cena_prace: 'Cena práce', naklady_ostatni: 'Ostatní náklady', nakupni_cena: 'Nákupní cena', prodejni_cena: 'Prodejní cena', prodano_za: 'Prodáno za',
  prodano_kdy: 'Datum prodeje', prodano_kanal: 'Kde prodáno', prodano_mena: 'Měna', poplatky: 'Poplatky', deadline: 'Termín', prijato_kdy: 'Datum přijetí',
  dokonceno_kdy: 'Datum dokončení', eshop_publikovano_kdy: 'Datum zveřejnění', ebayItemId: 'Číslo eBay inzerátu', instagramUrl: 'Odkaz na Instagram',
  timegrapher_in: 'Měření před servisem', timegrapher_out: 'Měření po servisu', zakaznik_jmeno: 'Jméno zákazníka', zakaznik_email: 'E-mail', zakaznik_telefon: 'Telefon',
  skladem: 'Skladem', min_limit: 'Minimální zásoba', nazev: 'Název', serial_number: 'Sériové číslo', kalibr: 'Kalibr', jmeno: 'Jméno',
};
/** Srozumitelná hláška pro formulář: které pole je špatně a co se čeká. */
export function inputError(error: z.ZodError): string {
  const seen = new Set<string>();
  for (const i of error.issues) {
    const key = String(i.path[0] ?? '');
    const why = i.code === 'too_big' ? (i.origin === 'string' ? `nejvýše ${i.maximum} znaků` : `nejvýše ${Number(i.maximum).toLocaleString('cs-CZ')}`)
      : i.code === 'too_small' ? (i.origin === 'string' ? 'je povinné' : 'nesmí být záporné')
        : i.code === 'invalid_type' && i.expected === 'number' ? 'musí být číslo'
          : i.code === 'invalid_type' && i.expected === 'int' ? 'musí být celé číslo'
            : i.code === 'custom' && i.message ? i.message : 'neplatná hodnota';
    seen.add(`${LABELS[key] ?? key}: ${why}`);
  }
  return `Zkontrolujte údaje. ${[...seen].slice(0, 5).join('; ')}.`;
}
