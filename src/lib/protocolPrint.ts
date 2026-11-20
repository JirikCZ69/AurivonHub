/**
 * Aurivon — oficiální servisní protokol (A4, tisk / export do PDF), česky nebo anglicky.
 * Tiskne se z Hubu (detail zakázky → Protokol). Zákazník na /track vidí přívětivý servisní záznam (lib/protocol.ts).
 *
 * Šablona je pevná (hlavička, pořadí bloků, typografie), obsah je modulární:
 *  - každý blok (MODULES níže) je samostatná funkce, která vrátí '' když k němu zakázka nemá data,
 *  - uvnitř bloků se vypíše jen to pole, které je vyplněné — žádné „—" ani „Not recorded",
 *  - pořadí / vypnutí bloku = úprava pole MODULES.
 * Jazyk: všechny texty šablony jsou v TEXTS (cs / en). Údaje zakázky (diagnostika, materiál…) se
 * vypisují tak, jak je hodinář zapsal — nic se nepřekládá ani nedomýšlí.
 * Zásady: žádná vymyšlená data, plně offline (styly inline, fonty se systémovým fallbackem), vše escapované.
 */
import type { Dil, Nabidka, Zakazka, ZakazkaDil, Zakaznik } from '@/generated/prisma/client';

export type PrintProtocolOrder = Zakazka & {
  zakaznik?: Zakaznik | null;
  dily?: (ZakazkaDil & { dil: Dil | null })[];
  /** Schválené nabídky (stačí poslední) — blok „Schválená nabídka" se vypíše, jen když existuje. */
  nabidky?: Nabidka[];
};

type ProtocolLang = 'cs' | 'en';

const TEXTS = {
  en: {
    htmlTitle: 'Service Protocol', atelier: 'Fine Watchmaking Atelier', document: 'Document',
    docName: 'Official Service Protocol', place: 'Prague, Czech Republic', watchId: 'Watch Identification', reference: 'Reference',
    client: 'Client', serial: 'Serial No.', caliber: 'Caliber', beatRate: 'Beat Rate', year: 'Year', case: 'Case',
    service: 'Service Performed', condition: 'Condition &amp; Parts', intake: 'Intake Findings', parts: 'Replaced Parts',
    accessories: 'Accessories', watchOnly: 'Watch only',
    findings: { vlas: 'hairline scratches', vrypy: 'deep scratches', cifernik: 'dial damage', sklo: 'crystal damage', lumi: 'missing lume' },
    acc: { tah: 'metal bracelet', kuze: 'leather strap', pryz: 'rubber strap', spona: 'buckle', box: 'box', papiry: 'papers' },
    component: 'Component',
    tg: 'Timegrapher Diagnostics', after: 'After service', intakeMeas: 'Intake measurement', compared: 'compared with intake',
    positions: (n: number) => `${n} position${n === 1 ? '' : 's'}`,
    avgRate: 's/day, average', avgAmp: 'amplitude, average', beatErr: 'ms, beat error', delta: 's/day, positional delta',
    position: 'Position', rate: 'Rate s/d', amp: 'Amplitude', be: 'Beat error ms', before: 'Before', afterCol: 'After',
    pos: { DU: 'Dial up', DD: 'Dial down', '3H': 'Crown right (3H)', '6H': 'Crown down (6H)', '9H': 'Crown left (9H)', '12H': 'Crown up (12H)' } as Record<string, string>,
    terms: 'Terms', water: 'Water Resistance', waterText: 'Water resistance is not guaranteed unless explicitly tested. Keep away from moisture.',
    warranty: 'Warranty', warrantyText: '12 months mechanical warranty on regulation and movement functionality.',
    signature: 'Signature', role: 'Watchmaker, Aurivon Atelier', dateAuth: 'Date of Authorization', atelierPlace: 'Aurivon Atelier, Czech Republic',
    footer: 'Aurivon — Service Protocol', ref: 'Ref.', ser: 'Ser.', print: 'Print / Export PDF',
    offer: 'Approved Estimate', item: 'Item', qty: 'Qty', price: 'Amount', total: 'Total', labour: 'Labour', part: 'Part',
    offerApproved: (v: number, d: string) => `Version ${v} · approved by client ${d}`,
  },
  cs: {
    htmlTitle: 'Servisní protokol', atelier: 'Hodinářský ateliér', document: 'Dokument',
    docName: 'Servisní protokol', place: 'Praha, Česká republika', watchId: 'Identifikace hodinek', reference: 'Číslo protokolu',
    client: 'Zákazník', serial: 'Výrobní číslo', caliber: 'Kalibr', beatRate: 'Frekvence', year: 'Rok výroby', case: 'Pouzdro',
    service: 'Provedený servis', condition: 'Stav a díly', intake: 'Stav při převzetí', parts: 'Vyměněné díly',
    accessories: 'Příslušenství', watchOnly: 'Pouze hodinky',
    findings: { vlas: 'jemné vlasové škrábance', vrypy: 'hluboké rýhy', cifernik: 'poškozený ciferník', sklo: 'poškozené sklo', lumi: 'chybějící luminiscence' },
    acc: { tah: 'kovový tah', kuze: 'kožený řemínek', pryz: 'pryžový řemínek', spona: 'spona', box: 'krabička', papiry: 'dokumenty' },
    component: 'Součástka',
    tg: 'Měření na vibrografu', after: 'Po servisu', intakeMeas: 'Vstupní měření', compared: 'porovnáno se vstupem',
    positions: (n: number) => `${n} ${n === 1 ? 'poloha' : n < 5 ? 'polohy' : 'poloh'}`,
    avgRate: 's/den, průměr', avgAmp: 'amplituda, průměr', beatErr: 'ms, chyba úderu', delta: 's/den, rozptyl poloh',
    position: 'Poloha', rate: 'Chod s/d', amp: 'Amplituda', be: 'Chyba úderu ms', before: 'Před', afterCol: 'Po',
    pos: { DU: 'Ciferník nahoru', DD: 'Ciferník dolů', '3H': 'Korunka vpravo (3H)', '6H': 'Korunka dole (6H)', '9H': 'Korunka vlevo (9H)', '12H': 'Korunka nahoře (12H)' } as Record<string, string>,
    terms: 'Podmínky', water: 'Vodotěsnost', waterText: 'Vodotěsnost není zaručena, pokud nebyla výslovně testována. Chraňte hodinky před vlhkostí.',
    warranty: 'Záruka', warrantyText: 'Záruka 12 měsíců na seřízení a funkčnost strojku.',
    signature: 'Podpis', role: 'Hodinář, Aurivon Atelier', dateAuth: 'Datum vystavení', atelierPlace: 'Aurivon Atelier, Česká republika',
    footer: 'Aurivon — Servisní protokol', ref: 'Č.', ser: 'V. č.', print: 'Tisk / Uložit PDF',
    offer: 'Schválená nabídka', item: 'Položka', qty: 'Množství', price: 'Částka', total: 'Celkem', labour: 'Práce', part: 'Díl',
    offerApproved: (v: number, d: string) => `Verze ${v} · schváleno zákazníkem ${d}`,
  },
};
type T = typeof TEXTS.en;

function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDate(d: Date | string | null | undefined): string {
  if (!d) return '';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '';
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`;
}

/** Frekvence kmitů jen u kalibrů, které známe s jistotou. Jinak ''. */
function detectBeatRate(brand: string | null, kalibr: string | null, model: string | null, lang: ProtocolLang): string {
  const text = `${brand || ''} ${kalibr || ''} ${model || ''}`.toLowerCase();
  const out = (n: string) => (lang === 'cs' ? `${n.replace(',', ' ')} A/h` : `${n} bph`);
  if (/36[\s,.]?000|el primero|\b4520\b|\b6159\b/.test(text)) return out('36,000');
  if (/18[\s,.]?000|\b(prim|cal\.?)\s*(50|52|55|57|66|68)\b|\b68\.[34]\b|\b66\.4\b/.test(text)) return out('18,000');
  if (/21[\s,.]?600|\b7s26\b|\bnh3[56]\b|\b4r3[56]\b|\b7009\b|\b6309\b/.test(text)) return out('21,600');
  if (/28[\s,.]?800|\beta\s?28\d\d\b|\bsw\s?200\b/.test(text)) return out('28,800');
  return '';
}

/** Rok výroby jen pokud je výslovně uveden v modelu, popisu nebo diagnostice. Žádný odhad. */
function extractProductionYear(order: PrintProtocolOrder): string {
  const text = `${order.model || ''} ${order.eshop_popis_cs || ''} ${order.diagnostika || ''}`;
  const m = text.match(/\b(19[2-9]\d|20[0-2]\d)\b/);
  return m ? m[1] : '';
}

// ── Vibrograf ────────────────────────────────────────────────────────────────

const POSITION_MAP: Record<string, string> = {
  DU: 'DU', CH: 'DU', DD: 'DD', CB: 'DD',
  CL: '9H', H9: '9H', CR: '3H', H3: '3H',
  CU: '12H', H12: '12H', CD: '6H', H6: '6H',
};
const POSITION_ORDER = ['DU', 'DD', '3H', '6H', '9H', '12H'];

interface TimegrapherReading { pos: string; d: number | null; a: number | null; b: number | null }

function num(v: unknown): number | null {
  const s = String(v ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();
  if (!s) return null;
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

/** Načte skutečně naměřené polohy. Prázdné hodnoty zůstávají null — nic se nedoplňuje. */
function parseTimegrapher(source: string | null | undefined): TimegrapherReading[] {
  if (!source) return [];
  let tg: unknown;
  try { tg = JSON.parse(source); } catch { return []; }
  if (!tg || typeof tg !== 'object') return [];
  const out: TimegrapherReading[] = [];
  const seen = new Set<string>();
  for (const [key, val] of Object.entries(tg as Record<string, unknown>)) {
    const pos = POSITION_MAP[key.toUpperCase()] || key.toUpperCase();
    if (seen.has(pos) || !val || typeof val !== 'object') continue;
    const e = val as Record<string, unknown>;
    const reading = { pos, d: num(e.d), a: num(e.a), b: num(e.b) };
    if (reading.d === null && reading.a === null && reading.b === null) continue;
    seen.add(pos);
    out.push(reading);
  }
  return out;
}

const sortPositions = (r: TimegrapherReading[]) =>
  [...r].sort((a, b) => (POSITION_ORDER.indexOf(a.pos) + 1 || 99) - (POSITION_ORDER.indexOf(b.pos) + 1 || 99));

function avg(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function spread(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length >= 2 ? Math.max(...v) - Math.min(...v) : null;
}

// ── Kontext a stavební kameny šablony ────────────────────────────────────────

type Ctx = {
  order: PrintProtocolOrder;
  lang: ProtocolLang;
  t: T;
  refCode: string;
  watchTitle: string;
  caliber: string;
  tgIn: TimegrapherReading[];
  tgOut: TimegrapherReading[];
};

/** Čísla: v češtině desetinná čárka a pravé minus. */
const fmtN = (lang: ProtocolLang, n: number | null, digits: number, signed = false) => {
  if (n === null) return '';
  const s = (signed && n > 0 ? '+' : '') + n.toFixed(digits);
  return lang === 'cs' ? s.replace('.', ',').replace('-', '−') : s;
};
const fmtAmp = (n: number | null) => (n === null ? '' : `${Math.round(n)}°`);

/** Řádek „popisek — hodnota"; prázdná hodnota = řádek se vůbec nevypíše. */
const row = (label: string, value: string) =>
  value ? `<div class="row"><div class="label">${label}</div><div class="val">${value}</div></div>` : '';

/** Blok s nadpisem; bez obsahu se nevypíše. */
const section = (title: string, body: string, aside = '', extraClass = '') =>
  body.trim() ? `<section class="${extraClass}"><div class="sec-head"><h2 class="serif">${title}</h2><div class="aside num">${aside}</div></div>${body}</section>` : '';

const list = (items: (string | false | null | undefined)[]) =>
  (items.filter(Boolean) as string[]).map(s => s.trim()).filter(Boolean);

// ── Moduly (pořadí = pořadí v protokolu) ─────────────────────────────────────

/** Identifikace hodinek — jen vyplněné údaje, mřížka se přizpůsobí počtu. */
function moduleIdentification(c: Ctx): string {
  const o = c.order, t = c.t;
  const client = o.zakaznik?.jmeno?.trim();
  const cells = [
    // Interní zákazník pro flipy / neznámý zákazník na protokol nepatří.
    [t.client, client && !/^(neznámý|unknown)|intern/i.test(client) ? client : ''],
    [t.serial, o.serial_number?.trim() || ''],
    [t.caliber, c.caliber],
    [t.beatRate, detectBeatRate(o.znacka, o.kalibr, o.model, c.lang)],
    [t.year, extractProductionYear(o)],
    [t.case, o.material_pouzdra?.trim() || ''],
  ].filter(([, v]) => v);
  if (!cells.length) return '';
  const cols = Math.min(cells.length, 4);
  return `<div class="ident" style="grid-template-columns:repeat(${cols},1fr)">${
    cells.map(([k, v]) => `<div><div class="label">${k}</div><div class="v num">${escapeHtml(v)}</div></div>`).join('')
  }</div><div class="hair"></div>`;
}

/** Provedené práce — výhradně to, co hodinář zapsal do diagnostiky. */
function moduleService(c: Ctx): string {
  const steps = (c.order.diagnostika || '')
    .split(/[\n;]+|(?<=\.)\s+/)
    .map(s => s.trim().replace(/^[-•*\d.)\s]+(?=\S)/, '').trim())
    .filter(s => s.length > 2)
    .slice(0, 12);
  const roman = ['I.', 'II.', 'III.', 'IV.', 'V.', 'VI.', 'VII.', 'VIII.', 'IX.', 'X.', 'XI.', 'XII.'];
  const body = steps.length
    ? `<ol>${steps.map((s, i) => `<li><span class="serif idx">${roman[i]}</span><span>${escapeHtml(s.charAt(0).toUpperCase() + s.slice(1))}</span></li>`).join('')}</ol>`
    : '';
  const from = formatDate(c.order.prijato_kdy);
  const to = formatDate(c.order.dokonceno_kdy);
  const period = from && to ? `${from} — ${to}` : to || from;
  return section(c.t.service, body, period);
}

/** Stav při převzetí, vyměněné díly, příslušenství — jen řádky s daty. */
function moduleCondition(c: Ctx): string {
  const o = c.order, t = c.t;
  const intake = list([
    o.audit_vlasecnice && t.findings.vlas,
    o.audit_vrypy && t.findings.vrypy,
    o.audit_cifernik && t.findings.cifernik,
    o.audit_sklo && t.findings.sklo,
    o.audit_lumi && t.findings.lumi,
    o.audit_jine,
  ]);
  const parts = (o.dily || []).map(d => `${d.dil?.nazev || t.component}${d.mnozstvi > 1 ? ` (${d.mnozstvi}×)` : ''}`);
  const accessories = list([
    o.prisl_tah && t.acc.tah,
    o.prisl_kuze && t.acc.kuze,
    o.prisl_pryz && t.acc.pryz,
    o.prisl_spona && t.acc.spona,
    o.prisl_box && t.acc.box,
    o.prisl_papiry && t.acc.papiry,
    o.prisl_jine,
  ]);
  return section(t.condition, [
    row(t.intake, escapeHtml(intake.join(', '))),
    row(t.parts, escapeHtml(parts.join(', '))),
    row(t.accessories, accessories.length ? escapeHtml(accessories.join(', ')) : o.prisl_nic ? t.watchOnly : ''),
  ].join(''));
}

/** Schválená nabídka — položky a cena tak, jak je zákazník schválil na /track (jen když existuje). */
function moduleOffer(c: Ctx): string {
  const o = (c.order.nabidky || []).filter(n => n.stav === 'SCHVALENO').sort((a, b) => b.verze - a.verze)[0];
  if (!o) return '';
  let items: { typ?: string; popis?: string; mnozstvi?: number; cena_kus?: number }[] = [];
  try { items = JSON.parse(o.polozky_json || '[]'); } catch { items = []; }
  items = items.filter(i => i && i.popis);
  if (!items.length) return '';
  const t = c.t, L = c.lang;
  const cur = o.mena === 'EUR' ? '€' : L === 'cs' ? 'Kč' : 'CZK';
  const money = (n: number) => `${n.toLocaleString(L === 'cs' ? 'cs-CZ' : 'en-GB', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} ${cur}`;
  const rows = items.map(i => {
    const q = Number(i.mnozstvi) || 1, p = Number(i.cena_kus) || 0;
    return `<tr><td class="pos">${escapeHtml(i.popis)}<span class="kind"> · ${i.typ === 'dil' ? t.part : t.labour}</span></td><td>${fmtN(L, q, Number.isInteger(q) ? 0 : 2)}</td><td class="amt">${money(q * p)}</td></tr>`;
  }).join('');
  const table = `<table class="offer"><thead><tr><th class="pos">${t.item}</th><th>${t.qty}</th><th class="amt">${t.price}</th></tr></thead><tbody>${rows}
    <tr class="total"><td class="pos">${t.total}</td><td></td><td class="amt">${money(o.cena_celkem)}</td></tr></tbody></table>`;
  return section(t.offer, table, escapeHtml(t.offerApproved(o.verze, formatDate(o.rozhodnuto_kdy))));
}

/** Vibrograf — po servisu (hlavní čísla), a pokud je i vstupní měření, srovnání před / po po polohách. */
function moduleTimegrapher(c: Ctx): string {
  const t = c.t, L = c.lang;
  const main = c.tgOut.length ? c.tgOut : c.tgIn;
  if (!main.length) return '';
  const compare = c.tgOut.length > 0 && c.tgIn.length > 0;
  const label = c.tgOut.length ? t.after : t.intakeMeas;

  const metric = (value: string, unit: string) => (value ? `<div><div class="serif big num">${value}</div><div class="label">${unit}</div></div>` : '');
  const delta = spread(main.map(r => r.d));
  const metrics = [
    metric(fmtN(L, avg(main.map(r => r.d)), 1, true), t.avgRate),
    metric(fmtAmp(avg(main.map(r => r.a))), t.avgAmp),
    metric(fmtN(L, avg(main.map(r => r.b)), 2), t.beatErr),
    metric(delta === null ? '' : fmtN(L, delta, 1), t.delta),
  ].filter(Boolean);
  const metricsHtml = metrics.length ? `<div class="metrics" style="grid-template-columns:repeat(${metrics.length},1fr)">${metrics.join('')}</div>` : '';

  // Sloupce jen pro veličiny, které jsou opravdu naměřené.
  const has = (rs: TimegrapherReading[], k: 'd' | 'a' | 'b') => rs.some(r => r[k] !== null);
  const cols = (['d', 'a', 'b'] as const).filter(k => has(main, k) || (compare && has(c.tgIn, k)));
  const head: Record<string, string> = { d: t.rate, a: t.amp, b: t.be };
  const cell = (r: TimegrapherReading | undefined, k: 'd' | 'a' | 'b') =>
    !r ? '' : k === 'd' ? fmtN(L, r.d, 1, true) : k === 'a' ? fmtAmp(r.a) : fmtN(L, r.b, 2);
  const posName = (p: string) => t.pos[p] ?? escapeHtml(p);

  const positions = sortPositions(compare ? [...c.tgOut, ...c.tgIn.filter(i => !c.tgOut.some(o => o.pos === i.pos))] : main);
  const byPos = (rs: TimegrapherReading[], pos: string) => rs.find(r => r.pos === pos);
  const table = compare
    ? `<table><thead><tr><th rowspan="2">${t.position}</th>${cols.map(k => `<th colspan="2">${head[k]}</th>`).join('')}</tr>
       <tr>${cols.map(() => `<th class="sub">${t.before}</th><th class="sub">${t.afterCol}</th>`).join('')}</tr></thead><tbody>${
        positions.map(p => `<tr><td class="pos">${posName(p.pos)}</td>${
          cols.map(k => `<td class="before">${cell(byPos(c.tgIn, p.pos), k)}</td><td>${cell(byPos(c.tgOut, p.pos), k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table>`
    : `<table><thead><tr><th>${t.position}</th>${cols.map(k => `<th>${head[k]}</th>`).join('')}</tr></thead><tbody>${
        positions.map(r => `<tr><td class="pos">${posName(r.pos)}</td>${cols.map(k => `<td>${cell(r, k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table>`;

  const aside = `${label} · ${t.positions(main.length)}${compare ? ` · ${t.compared}` : ''}`;
  return section(t.tg, metricsHtml + table, aside);
}

/** Podmínky — pevný text šablony (nejsou to data zakázky). */
function moduleTerms(c: Ctx): string {
  const t = c.t;
  return section(t.terms, [row(t.water, t.waterText), row(t.warranty, t.warrantyText)].join(''), '', 'terms');
}

function moduleSignature(c: Ctx): string {
  const t = c.t;
  const completed = formatDate(c.order.dokonceno_kdy);
  return `<div class="sign">
    <div><div class="line"></div><div class="label" style="margin-top:6px">${t.signature}</div><div class="who">Jiří Podolský</div><div class="sub">${t.role}</div></div>
    <div><div class="line"></div><div class="label" style="margin-top:6px">${t.dateAuth}</div>${completed ? `<div class="who num">${completed}</div>` : ''}<div class="sub">${t.atelierPlace}</div></div>
  </div>`;
}

/** Moduly těla protokolu v pořadí. Blok bez dat vrátí '' a v protokolu není. */
const MODULES: ((c: Ctx) => string)[] = [
  moduleIdentification,
  moduleService,
  moduleCondition,
  moduleOffer,
  moduleTimegrapher,
  moduleTerms,
  moduleSignature,
];

export function buildPrintProtocolHtml(order: PrintProtocolOrder, lang: ProtocolLang = 'en', opts: { autoPrint?: boolean } = {}): string {
  const t = TEXTS[lang];
  const brand = (order.znacka || '').trim();
  const model = (order.model || '').trim();
  const watchTitle = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  // Značku doplníme jen k čistě číselnému označení („68.4" → „Prim 68.4"); „ETA 2824-2" nebo „Cal. 565" necháme být.
  const rawCal = order.kalibr?.trim() || '';
  const caliber = !rawCal ? '' : /^[\d.\-\s/]+$/.test(rawCal) ? `${brand} ${rawCal}`.trim() : rawCal;
  const ctx: Ctx = {
    order, lang, t, watchTitle, caliber,
    refCode: `AUR-${String(order.id).padStart(4, '0')}`,
    tgIn: parseTimegrapher(order.timegrapher_in),
    tgOut: parseTimegrapher(order.timegrapher_out),
  };
  const body = MODULES.map(m => m(ctx)).filter(Boolean).join('\n');
  const serial = order.serial_number?.trim();
  // Tisk až po načtení písem, ať se na papír nedostane náhradní font.
  const autoPrint = opts.autoPrint
    ? `<script>window.addEventListener('load',function(){(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},150)})})</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Aurivon — ${t.htmlTitle} ${ctx.refCode}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; }
  body { font-family: Inter, "Segoe UI", Helvetica, Arial, sans-serif; color: #000; background: #d4d4d4; }
  .serif { font-family: "Playfair Display", Georgia, "Times New Roman", serif; }
  .page { width: 210mm; min-height: 297mm; margin: 24px auto; background: #fff; padding: 13mm 16mm; display: flex; flex-direction: column;
          box-shadow: 0 0 0 1px rgba(0,0,0,.08), 0 20px 50px -20px rgba(0,0,0,.3); }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; } .no-print { display: none !important; } section, .sign, .metrics, table { break-inside: avoid; } }
  @media screen and (max-width: 820px) { .page { width: 100%; min-height: 0; margin: 0; padding: 20px 16px; } .ident { grid-template-columns: 1fr 1fr !important; row-gap: 12px; } .metrics { grid-template-columns: 1fr 1fr !important; } }
  .label { font-size: 9px; letter-spacing: .12em; text-transform: uppercase; font-weight: 500; }
  .num { font-variant-numeric: tabular-nums; }
  header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 16px; border-bottom: 1px solid #000; }
  .brand { font-size: 24px; letter-spacing: .26em; line-height: 1; }
  .doc { text-align: right; font-size: 10px; line-height: 1.6; }
  .title { margin-top: 24px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; }
  h1 { font-size: 31px; line-height: 1.05; margin: 6px 0 0; font-weight: 400; }
  .seal { border: 1px solid #000; padding: 6px 14px; text-align: right; position: relative; white-space: nowrap; }
  .seal::before, .seal::after { content: ""; position: absolute; width: 6px; height: 6px; border: 1px solid #000; background: #fff; }
  .seal::before { top: -4px; left: -4px; } .seal::after { bottom: -4px; right: -4px; }
  .seal .v { font-size: 17px; }
  .hair { height: 1px; background: #000; margin-top: 16px; }
  .ident { display: grid; column-gap: 24px; row-gap: 14px; margin-top: 16px; font-size: 11.5px; }
  .ident .v { font-weight: 500; margin-top: 2px; }
  h2 { font-size: 13px; letter-spacing: .13em; text-transform: uppercase; font-weight: 400; margin: 0; }
  section { margin-top: 22px; }
  .sec-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; border-bottom: 1px solid #000; padding-bottom: 8px; }
  .sec-head .aside { font-size: 9.5px; text-align: right; }
  ol { list-style: none; padding: 0; margin: 10px 0 0; font-size: 12px; }
  ol li { display: flex; margin-bottom: 6px; line-height: 1.45; } .idx { font-style: italic; width: 34px; flex-shrink: 0; }
  .row { display: flex; padding: 8px 0; border-bottom: 1px solid rgba(0,0,0,.2); font-size: 12px; }
  .row:last-child { border-bottom: 0; } .row .label { width: 125px; flex-shrink: 0; padding-top: 2px; } .row .val { flex: 1; line-height: 1.5; }
  .terms .row { font-size: 11px; }
  .metrics { display: grid; border: 1px solid #000; margin-top: 14px; }
  .metrics > div { text-align: center; padding: 14px 4px; } .metrics > div + div { border-left: 1px solid #000; }
  .metrics .big { font-size: 26px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 11px; font-variant-numeric: tabular-nums; }
  th, td { text-align: center; padding: 4px; border-bottom: 1px solid rgba(0,0,0,.15); }
  th { font-weight: 500; font-size: 9px; letter-spacing: .12em; text-transform: uppercase; } th.sub { font-size: 8px; color: #555; }
  td.pos { text-align: left; } td.before { color: #666; }
  table.offer th.pos { text-align: left; } table.offer .amt { text-align: right; white-space: nowrap; } table.offer .kind { color: #666; font-size: 9.5px; }
  table.offer tr.total td { border-top: 1px solid #000; border-bottom: 0; font-weight: 600; padding-top: 6px; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 30px; }
  .sign .line { height: 48px; border-bottom: 1px solid #000; }
  .sign .who { font-size: 12px; margin-top: 8px; font-weight: 500; } .sign .sub { font-size: 10px; }
  footer { margin-top: auto; padding-top: 24px; display: flex; justify-content: space-between; font-size: 7.5px; letter-spacing: .13em; text-transform: uppercase; }
  .print { position: fixed; right: 24px; bottom: 24px; background: #000; color: #fff; border: 0; font: 500 11px Inter, sans-serif; letter-spacing: .13em; text-transform: uppercase; padding: 12px 20px; cursor: pointer; }
</style>
</head>
<body>
<div class="page">
  <header>
    <div><div class="serif brand">AURIVON</div><div class="label" style="margin-top:6px">${t.atelier}</div></div>
    <div class="doc"><div class="label">${t.document}</div><div>${t.docName}</div><div style="margin-top:6px">${t.place}</div></div>
  </header>

  <div class="title">
    <div><div class="label">${t.watchId}</div><h1 class="serif">${escapeHtml(ctx.watchTitle)}</h1></div>
    <div class="seal"><div class="label" style="font-size:7.5px">${t.reference}</div><div class="serif v num">${ctx.refCode}</div></div>
  </div>
  <div class="hair"></div>

  ${body}

  <footer><span>${t.footer}</span><span class="num">${t.ref} ${ctx.refCode}${serial ? ` · ${t.ser} ${escapeHtml(serial)}` : ''}</span><span>Aurivon Atelier</span></footer>
</div>
<button class="print no-print" onclick="window.print()">${t.print}</button>
${autoPrint}
</body>
</html>`;
}
