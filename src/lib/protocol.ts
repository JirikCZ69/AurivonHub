/**
 * Aurivon — oficiální servisní protokol (A4, tisk / export do PDF).
 *
 * Šablona je pevná (hlavička, pořadí bloků, typografie), obsah je modulární:
 *  - každý blok (MODULES níže) je samostatná funkce, která vrátí '' když k němu zakázka nemá data,
 *  - uvnitř bloků se vypíše jen to pole, které je vyplněné — žádné „—" ani „Not recorded",
 *  - pořadí / vypnutí bloku = úprava pole MODULES.
 * Zásady: žádná vymyšlená data, plně offline (styly inline, fonty se systémovým fallbackem), vše escapované.
 */
import type { Dil, Zakazka, ZakazkaDil, Zakaznik } from '@prisma/client';

export type ProtocolOrder = Zakazka & {
  zakaznik?: Zakaznik | null;
  dily?: (ZakazkaDil & { dil: Dil | null })[];
};

export function escapeHtml(str: unknown): string {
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
function detectBeatRate(brand: string | null, kalibr: string | null, model: string | null): string {
  const text = `${brand || ''} ${kalibr || ''} ${model || ''}`.toLowerCase();
  if (/36[\s,.]?000|el primero|\b4520\b|\b6159\b/.test(text)) return '36,000 bph';
  if (/18[\s,.]?000|\b(prim|cal\.?)\s*(50|52|55|57|66|68)\b|\b68\.[34]\b|\b66\.4\b/.test(text)) return '18,000 bph';
  if (/21[\s,.]?600|\b7s26\b|\bnh3[56]\b|\b4r3[56]\b|\b7009\b|\b6309\b/.test(text)) return '21,600 bph';
  if (/28[\s,.]?800|\beta\s?28\d\d\b|\bsw\s?200\b/.test(text)) return '28,800 bph';
  return '';
}

/** Rok výroby jen pokud je výslovně uveden v modelu, popisu nebo diagnostice. Žádný odhad. */
function extractProductionYear(order: ProtocolOrder): string {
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
const POSITION_LABEL: Record<string, string> = {
  // Stejné názvy jako v AurivonTG (CROWN RIGHT (3H) …), ať protokol odpovídá tomu, co hodinář měřil.
  DU: 'Dial up', DD: 'Dial down', '3H': 'Crown right (3H)', '6H': 'Crown down (6H)', '9H': 'Crown left (9H)', '12H': 'Crown up (12H)',
};

export interface TimegrapherReading { pos: string; d: number | null; a: number | null; b: number | null }

function num(v: unknown): number | null {
  const s = String(v ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();
  if (!s) return null;
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

/** Načte skutečně naměřené polohy. Prázdné hodnoty zůstávají null — nic se nedoplňuje. */
export function parseTimegrapher(source: string | null | undefined): TimegrapherReading[] {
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

const fmt = (n: number | null, digits: number, signed = false) =>
  n === null ? '' : (signed && n > 0 ? '+' : '') + n.toFixed(digits);
const fmtAmp = (n: number | null) => (n === null ? '' : `${Math.round(n)}°`);

// ── Kontext a stavební kameny šablony ────────────────────────────────────────

type Ctx = {
  order: ProtocolOrder;
  refCode: string;
  watchTitle: string;
  caliber: string;
  tgIn: TimegrapherReading[];
  tgOut: TimegrapherReading[];
};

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
  const o = c.order;
  const client = o.zakaznik?.jmeno?.trim();
  const cells = [
    // Interní zákazník pro flipy / neznámý zákazník na protokol nepatří.
    ['Client', client && !/^(neznámý|unknown)|intern/i.test(client) ? client : ''],
    ['Serial No.', o.serial_number?.trim() || ''],
    ['Caliber', c.caliber],
    ['Beat Rate', detectBeatRate(o.znacka, o.kalibr, o.model)],
    ['Year', extractProductionYear(o)],
    ['Case', o.material_pouzdra?.trim() || ''],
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
  return section('Service Performed', body, period);
}

/** Stav při převzetí, vyměněné díly, příslušenství — jen řádky s daty. */
function moduleCondition(c: Ctx): string {
  const o = c.order;
  const intake = list([
    o.audit_vlasecnice && 'hairline scratches',
    o.audit_vrypy && 'deep scratches',
    o.audit_cifernik && 'dial damage',
    o.audit_sklo && 'crystal damage',
    o.audit_lumi && 'missing lume',
    o.audit_jine,
  ]);
  const parts = (o.dily || []).map(d => `${d.dil?.nazev || 'Component'}${d.mnozstvi > 1 ? ` (${d.mnozstvi}×)` : ''}`);
  const accessories = list([
    o.prisl_tah && 'metal bracelet',
    o.prisl_kuze && 'leather strap',
    o.prisl_pryz && 'rubber strap',
    o.prisl_spona && 'buckle',
    o.prisl_box && 'box',
    o.prisl_papiry && 'papers',
    o.prisl_jine,
  ]);
  return section('Condition &amp; Parts', [
    row('Intake Findings', escapeHtml(intake.join(', '))),
    row('Replaced Parts', escapeHtml(parts.join(', '))),
    row('Accessories', accessories.length ? escapeHtml(accessories.join(', ')) : o.prisl_nic ? 'Watch only' : ''),
  ].join(''));
}

/** Vibrograf — po servisu (hlavní čísla), a pokud je i vstupní měření, srovnání před / po po polohách. */
function moduleTimegrapher(c: Ctx): string {
  const main = c.tgOut.length ? c.tgOut : c.tgIn;
  if (!main.length) return '';
  const compare = c.tgOut.length > 0 && c.tgIn.length > 0;
  const label = c.tgOut.length ? 'After service' : 'Intake measurement';

  const metric = (value: string, unit: string) => (value ? `<div><div class="serif big num">${value}</div><div class="label">${unit}</div></div>` : '');
  const delta = spread(main.map(r => r.d));
  const metrics = [
    metric(fmt(avg(main.map(r => r.d)), 1, true), 's/day, average'),
    metric(fmtAmp(avg(main.map(r => r.a))), 'amplitude, average'),
    metric(fmt(avg(main.map(r => r.b)), 2), 'ms, beat error'),
    metric(delta === null ? '' : fmt(delta, 1), 's/day, positional delta'),
  ].filter(Boolean);
  const metricsHtml = metrics.length ? `<div class="metrics" style="grid-template-columns:repeat(${metrics.length},1fr)">${metrics.join('')}</div>` : '';

  // Sloupce jen pro veličiny, které jsou opravdu naměřené.
  const has = (rs: TimegrapherReading[], k: 'd' | 'a' | 'b') => rs.some(r => r[k] !== null);
  const cols = (['d', 'a', 'b'] as const).filter(k => has(main, k) || (compare && has(c.tgIn, k)));
  const head: Record<string, string> = { d: 'Rate s/d', a: 'Amplitude', b: 'Beat error ms' };
  const cell = (r: TimegrapherReading | undefined, k: 'd' | 'a' | 'b') =>
    !r ? '' : k === 'd' ? fmt(r.d, 1, true) : k === 'a' ? fmtAmp(r.a) : fmt(r.b, 2);

  const positions = sortPositions(compare ? [...c.tgOut, ...c.tgIn.filter(i => !c.tgOut.some(o => o.pos === i.pos))] : main);
  const byPos = (rs: TimegrapherReading[], pos: string) => rs.find(r => r.pos === pos);
  const table = compare
    ? `<table><thead><tr><th rowspan="2">Position</th>${cols.map(k => `<th colspan="2">${head[k]}</th>`).join('')}</tr>
       <tr>${cols.map(() => '<th class="sub">Before</th><th class="sub">After</th>').join('')}</tr></thead><tbody>${
        positions.map(p => `<tr><td class="pos">${POSITION_LABEL[p.pos] ?? escapeHtml(p.pos)}</td>${
          cols.map(k => `<td class="before">${cell(byPos(c.tgIn, p.pos), k)}</td><td>${cell(byPos(c.tgOut, p.pos), k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table>`
    : `<table><thead><tr><th>Position</th>${cols.map(k => `<th>${head[k]}</th>`).join('')}</tr></thead><tbody>${
        positions.map(r => `<tr><td class="pos">${POSITION_LABEL[r.pos] ?? escapeHtml(r.pos)}</td>${cols.map(k => `<td>${cell(r, k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table>`;

  const aside = `${label} · ${main.length} position${main.length === 1 ? '' : 's'}${compare ? ' · compared with intake' : ''}`;
  return section('Timegrapher Diagnostics', metricsHtml + table, aside);
}

/** Podmínky — pevný text šablony (nejsou to data zakázky). */
function moduleTerms(): string {
  return section('Terms', [
    row('Water Resistance', 'Water resistance is not guaranteed unless explicitly tested. Keep away from moisture.'),
    row('Warranty', '12 months mechanical warranty on regulation and movement functionality.'),
  ].join(''), '', 'terms');
}

function moduleSignature(c: Ctx): string {
  const completed = formatDate(c.order.dokonceno_kdy);
  return `<div class="sign">
    <div><div class="line"></div><div class="label" style="margin-top:6px">Signature</div><div class="who">Jiří Podolský</div><div class="sub">Watchmaker, Aurivon Atelier</div></div>
    <div><div class="line"></div><div class="label" style="margin-top:6px">Date of Authorization</div>${completed ? `<div class="who num">${completed}</div>` : ''}<div class="sub">Aurivon Atelier, Czech Republic</div></div>
  </div>`;
}

/** Moduly těla protokolu v pořadí. Blok bez dat vrátí '' a v protokolu není. */
const MODULES: ((c: Ctx) => string)[] = [
  moduleIdentification,
  moduleService,
  moduleCondition,
  moduleTimegrapher,
  moduleTerms,
  moduleSignature,
];

export function buildProtocolHtml(order: ProtocolOrder): string {
  const brand = (order.znacka || '').trim();
  const model = (order.model || '').trim();
  const watchTitle = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  // Značku doplníme jen k čistě číselnému označení („68.4" → „Prim 68.4"); „ETA 2824-2" nebo „Cal. 565" necháme být.
  const rawCal = order.kalibr?.trim() || '';
  const caliber = !rawCal ? '' : /^[\d.\-\s/]+$/.test(rawCal) ? `${brand} ${rawCal}`.trim() : rawCal;
  const ctx: Ctx = {
    order, watchTitle, caliber,
    refCode: `AUR-${String(order.id).padStart(4, '0')}`,
    tgIn: parseTimegrapher(order.timegrapher_in),
    tgOut: parseTimegrapher(order.timegrapher_out),
  };
  const body = MODULES.map(m => m(ctx)).filter(Boolean).join('\n');
  const serial = order.serial_number?.trim();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Aurivon — Service Protocol ${ctx.refCode}</title>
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
    <div><div class="serif brand">AURIVON</div><div class="label" style="margin-top:6px">Fine Watchmaking Atelier</div></div>
    <div class="doc"><div class="label">Document</div><div>Official Service Protocol</div><div style="margin-top:6px">Prague, Czech Republic</div></div>
  </header>

  <div class="title">
    <div><div class="label">Watch Identification</div><h1 class="serif">${escapeHtml(ctx.watchTitle)}</h1></div>
    <div class="seal"><div class="label" style="font-size:7.5px">Reference</div><div class="serif v num">${ctx.refCode}</div></div>
  </div>
  <div class="hair"></div>

  ${body}

  <footer><span>Aurivon — Service Protocol</span><span class="num">Ref. ${ctx.refCode}${serial ? ` · Ser. ${escapeHtml(serial)}` : ''}</span><span>Aurivon Atelier</span></footer>
</div>
<button class="print no-print" onclick="window.print()">Print / Export PDF</button>
</body>
</html>`;
}
