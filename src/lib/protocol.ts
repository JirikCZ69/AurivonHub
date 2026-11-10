/**
 * Aurivon — oficiální servisní protokol (A4, tisk / export do PDF).
 *
 * Zásady:
 * - Žádná vymyšlená data. Co v zakázce není, se v protokolu zobrazí jako „—" (Not recorded).
 * - Plně offline: žádný Tailwind CDN, styly jsou inline. Webové fonty mají systémový fallback.
 * - Všechny hodnoty z databáze jsou escapované.
 */
import type { Dil, Zakazka, ZakazkaDil, Zakaznik } from '@prisma/client';

export type ProtocolOrder = Zakazka & {
  zakaznik?: Zakaznik | null;
  dily?: (ZakazkaDil & { dil: Dil | null })[];
};

const NOT_RECORDED = '—';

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
  if (!d) return NOT_RECORDED;
  const date = new Date(d);
  if (isNaN(date.getTime())) return NOT_RECORDED;
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`;
}

/** Frekvence kmitů jen u kalibrů, které známe s jistotou. Jinak „—". */
function detectBeatRate(kalibr: string | null, model: string | null): string {
  const text = `${kalibr || ''} ${model || ''}`.toLowerCase();
  if (/36[\s,.]?000|el primero|\b4520\b|\b6159\b/.test(text)) return '36,000 bph';
  if (/18[\s,.]?000|\b(prim|cal\.?)\s*(50|52|55|57|66|68)\b|\b68\.[34]\b|\b66\.4\b/.test(text)) return '18,000 bph';
  if (/21[\s,.]?600|\b7s26\b|\bnh3[56]\b|\b4r3[56]\b|\b7009\b|\b6309\b/.test(text)) return '21,600 bph';
  if (/28[\s,.]?800|\beta\s?28\d\d\b|\bsw\s?200\b/.test(text)) return '28,800 bph';
  return NOT_RECORDED;
}

/** Rok výroby jen pokud je výslovně uveden v modelu, popisu nebo diagnostice. Žádný odhad. */
function extractProductionYear(order: ProtocolOrder): string {
  const text = `${order.model || ''} ${order.eshop_popis_cs || ''} ${order.diagnostika || ''}`;
  const m = text.match(/\b(19[2-9]\d|20[0-2]\d)\b/);
  return m ? m[1] : NOT_RECORDED;
}

const POSITION_MAP: Record<string, string> = {
  DU: 'DU', CH: 'DU', DD: 'DD', CB: 'DD',
  CL: '9H', H9: '9H', CR: '3H', H3: '3H',
  CU: '12H', H12: '12H', CD: '6H', H6: '6H',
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

function avg(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function fmt(n: number | null, digits: number, signed = false): string {
  if (n === null) return NOT_RECORDED;
  return (signed && n > 0 ? '+' : '') + n.toFixed(digits);
}

export function buildProtocolHtml(order: ProtocolOrder): string {
  const brand = (order.znacka || '').trim();
  const model = (order.model || '').trim();
  const watchTitle = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();

  // Značku doplníme jen k čistě číselnému označení („68.4" → „Prim 68.4"); „ETA 2824-2" nebo „Cal. 565" necháme být.
  const rawCal = order.kalibr?.trim() || '';
  const caliber = !rawCal ? NOT_RECORDED : /^[\d.\-\s/]+$/.test(rawCal) ? `${brand} ${rawCal}` : rawCal;
  const refCode = `AUR-${String(order.id).padStart(4, '0')}`;

  // Provedené práce = výhradně to, co hodinář zapsal do diagnostiky.
  const steps = (order.diagnostika || '')
    .split(/[\n;]+|(?<=\.)\s+/)
    .map((s) => s.trim().replace(/^[-•*]\s*/, ''))
    .filter((s) => s.length > 2)
    .slice(0, 8);
  const roman = ['I.', 'II.', 'III.', 'IV.', 'V.', 'VI.', 'VII.', 'VIII.'];
  const stepsHtml = steps.length
    ? steps.map((s, i) => `<li><span class="serif idx">${roman[i]}</span><span>${escapeHtml(s.charAt(0).toUpperCase() + s.slice(1))}</span></li>`).join('')
    : `<li><span class="serif idx">—</span><span>Not recorded.</span></li>`;

  // Vstupní stav = výhradně zaškrtnutý audit.
  const intake = [
    order.audit_vlasecnice && 'hairline scratches',
    order.audit_vrypy && 'deep scratches',
    order.audit_cifernik && 'dial damage',
    order.audit_sklo && 'crystal damage',
    order.audit_lumi && 'missing lume',
    order.audit_jine?.trim(),
  ].filter(Boolean) as string[];

  const parts = (order.dily || [])
    .map((d) => `${d.dil?.nazev || 'Component'}${d.mnozstvi > 1 ? ` (${d.mnozstvi}×)` : ''}`);

  const accessories = [
    order.prisl_tah && 'metal bracelet',
    order.prisl_kuze && 'leather strap',
    order.prisl_pryz && 'rubber strap',
    order.prisl_spona && 'buckle',
    order.prisl_box && 'box',
    order.prisl_papiry && 'papers',
    order.prisl_jine?.trim(),
  ].filter(Boolean) as string[];

  const tgOut = parseTimegrapher(order.timegrapher_out);
  const readings = tgOut.length ? tgOut : parseTimegrapher(order.timegrapher_in);
  const tgLabel = tgOut.length ? 'Final measurement' : readings.length ? 'Intake measurement' : '';
  const rate = avg(readings.map((r) => r.d));
  const amp = avg(readings.map((r) => r.a));
  const beat = avg(readings.map((r) => r.b));
  const tgRows = readings.map((r) => `<tr><td>${escapeHtml(r.pos)}</td><td>${fmt(r.d, 1, true)}</td><td>${r.a === null ? NOT_RECORDED : Math.round(r.a) + '°'}</td><td>${fmt(r.b, 2)}</td></tr>`).join('');

  const row = (label: string, value: string) =>
    `<div class="row"><div class="label">${label}</div><div class="val">${value}</div></div>`;

  const completed = formatDate(order.dokonceno_kdy);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Aurivon — Service Protocol ${refCode}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;1,400&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; }
  body { font-family: Inter, "Segoe UI", Helvetica, Arial, sans-serif; color: #000; background: #d4d4d4; }
  .serif { font-family: "Playfair Display", Georgia, "Times New Roman", serif; }
  .page { width: 210mm; min-height: 297mm; margin: 24px auto; background: #fff; padding: 13mm 16mm; display: flex; flex-direction: column;
          box-shadow: 0 0 0 1px rgba(0,0,0,.08), 0 20px 50px -20px rgba(0,0,0,.3); }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; } .no-print { display: none !important; } }
  @media screen and (max-width: 820px) { .page { width: 100%; min-height: 0; margin: 0; padding: 20px 16px; } .grid4 { grid-template-columns: 1fr 1fr !important; row-gap: 12px; } }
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
  .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); column-gap: 24px; margin-top: 16px; font-size: 11.5px; }
  .grid4 .v { font-weight: 500; margin-top: 2px; }
  h2 { font-size: 13px; letter-spacing: .13em; text-transform: uppercase; font-weight: 400; margin: 0; }
  section { margin-top: 22px; }
  .sec-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #000; padding-bottom: 8px; }
  ol { list-style: none; padding: 0; margin: 10px 0 0; font-size: 12px; }
  ol li { display: flex; margin-bottom: 6px; } .idx { font-style: italic; width: 30px; flex-shrink: 0; }
  .row { display: flex; padding: 8px 0; border-bottom: 1px solid rgba(0,0,0,.2); font-size: 12px; }
  .row:last-child { border-bottom: 0; } .row .label { width: 125px; flex-shrink: 0; padding-top: 2px; } .row .val { flex: 1; line-height: 1.5; }
  .metrics { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #000; margin-top: 14px; }
  .metrics > div { text-align: center; padding: 14px 4px; } .metrics > div + div { border-left: 1px solid #000; }
  .metrics .big { font-size: 28px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 11px; font-variant-numeric: tabular-nums; }
  th, td { text-align: center; padding: 4px; border-bottom: 1px solid rgba(0,0,0,.15); } th { font-weight: 500; font-size: 9px; letter-spacing: .12em; text-transform: uppercase; }
  .muted { color: #555; font-size: 11.5px; margin-top: 10px; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 30px; }
  .sign .line { height: 48px; border-bottom: 1px solid #000; }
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
    <div><div class="label">Watch Identification</div><h1 class="serif">${escapeHtml(watchTitle) || NOT_RECORDED}</h1></div>
    <div class="seal"><div class="label" style="font-size:7.5px">Reference</div><div class="serif v num">${refCode}</div></div>
  </div>
  <div class="hair"></div>

  <div class="grid4">
    <div><div class="label">Serial No.</div><div class="v num">${escapeHtml(order.serial_number?.trim()) || NOT_RECORDED}</div></div>
    <div><div class="label">Year</div><div class="v num">${extractProductionYear(order)}</div></div>
    <div><div class="label">Caliber</div><div class="v num">${escapeHtml(caliber)}</div></div>
    <div><div class="label">Beat Rate</div><div class="v num">${detectBeatRate(order.kalibr, order.model)}</div></div>
  </div>
  <div class="hair"></div>

  <section>
    <div class="sec-head" style="border:0;padding:0"><h2 class="serif">Service Performed</h2><div class="num" style="font-size:9px">${formatDate(order.prijato_kdy)} — ${completed}</div></div>
    <ol>${stepsHtml}</ol>
  </section>

  <section>
    <div class="sec-head"><h2 class="serif">Condition &amp; Parts</h2></div>
    ${row('Case', escapeHtml(order.material_pouzdra?.trim()) || NOT_RECORDED)}
    ${row('Intake Findings', intake.length ? escapeHtml(intake.join(', ')) : 'No defects recorded at intake.')}
    ${row('Replaced Parts', parts.length ? escapeHtml(parts.join(', ')) : 'None recorded.')}
    ${row('Accessories', accessories.length ? escapeHtml(accessories.join(', ')) : 'Watch only.')}
  </section>

  <section>
    <div class="sec-head"><h2 class="serif">Timegrapher Diagnostics</h2><div style="font-size:10px">${tgLabel ? `${tgLabel} · ${readings.length} position${readings.length === 1 ? '' : 's'}` : ''}</div></div>
    ${readings.length ? `
    <div class="metrics">
      <div><div class="serif big num">${fmt(rate, 1, true)}</div><div class="label">s/day, average</div></div>
      <div><div class="serif big num">${amp === null ? NOT_RECORDED : Math.round(amp) + '°'}</div><div class="label">amplitude, average</div></div>
      <div><div class="serif big num">${fmt(beat, 2)}</div><div class="label">ms, beat error</div></div>
    </div>
    <table><thead><tr><th>Position</th><th>Rate s/d</th><th>Amplitude</th><th>Beat error ms</th></tr></thead><tbody>${tgRows}</tbody></table>`
    : `<p class="muted">No timegrapher measurement recorded.</p>`}
  </section>

  <section style="font-size:11.5px">
    ${row('Water Resistance', 'Water resistance is not guaranteed unless explicitly tested. Keep away from moisture.')}
    ${row('Warranty', '12 months mechanical warranty on regulation and movement functionality.')}
  </section>

  <div class="sign">
    <div><div class="line"></div><div class="label" style="margin-top:6px">Signature</div><div style="font-size:12px;margin-top:8px;font-weight:500">Jiří Podolský</div><div style="font-size:10px">Watchmaker, Aurivon Atelier</div></div>
    <div><div class="line"></div><div class="label" style="margin-top:6px">Date of Authorization</div><div style="font-size:12px;margin-top:8px;font-weight:500">${completed}</div><div style="font-size:10px">Aurivon Atelier, Czech Republic</div></div>
  </div>

  <footer><span>Aurivon — Service Protocol</span><span class="num">Ref. ${refCode}${order.serial_number?.trim() ? ` · Ser. ${escapeHtml(order.serial_number.trim())}` : ''}</span><span>Page 1 / 1</span></footer>
</div>
<button class="print no-print" onclick="window.print()">Print / Export PDF</button>
</body>
</html>`;
}
