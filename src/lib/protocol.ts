/**
 * Aurivon — servisní záznam pro zákazníka (obrazovka i tisk / PDF), česky nebo anglicky.
 *
 * Psaný lidsky: čísla z vibrografu se převádějí do vět („za den se předběhnou zhruba o 3 sekundy"),
 * technický detail po polohách zůstává jako rozbalovací tabulka.
 * Obsah je modulární:
 *  - každý blok (MODULES níže) je samostatná funkce, která vrátí '' když k němu zakázka nemá data,
 *  - uvnitř bloků se vypíše jen to pole, které je vyplněné — žádné „—" ani „Not recorded",
 *  - pořadí / vypnutí bloku = úprava pole MODULES.
 * Jazyk: všechny texty šablony jsou v TEXTS (cs / en). Údaje zakázky (diagnostika, materiál…) se
 * vypisují tak, jak je hodinář zapsal — nic se nepřekládá ani nedomýšlí.
 * Zásady: žádná vymyšlená data, styly inline, fonty se systémovým fallbackem, vše escapované.
 */
import type { Dil, Nabidka, Zakazka, ZakazkaDil, Zakaznik } from '@/generated/prisma/client';

export type ProtocolOrder = Zakazka & {
  zakaznik?: Zakaznik | null;
  dily?: (ZakazkaDil & { dil: Dil | null })[];
  /** Schválené nabídky (stačí poslední) — blok „Schválená nabídka" se vypíše, jen když existuje. */
  nabidky?: Nabidka[];
};

export type ProtocolLang = 'cs' | 'en';
export const parseProtocolLang = (v: unknown): ProtocolLang => (v === 'en' ? 'en' : v === 'cs' ? 'cs' : 'en');

const TEXTS = {
  en: {
    htmlTitle: 'Service record', atelier: 'Watchmaking atelier', kicker: 'Your watch after service',
    hello: (name: string) => `Hello ${name}, here is everything we did for your watch.`,
    helloAnon: 'Here is everything we did for this watch.',
    reference: 'Record no.', received: 'Received', finished: 'Finished',
    client: 'Owner', serial: 'Serial no.', caliber: 'Movement', beatRate: 'Beat rate', year: 'Year', case: 'Case',
    service: 'What we did', condition: 'How it arrived', intake: 'Noticed at intake', parts: 'New parts', accessories: 'Came with', watchOnly: 'Just the watch',
    findings: { vlas: 'fine hairline scratches', vrypy: 'deeper scratches', cifernik: 'dial wear', sklo: 'crystal damage', lumi: 'missing lume' },
    acc: { tah: 'metal bracelet', kuze: 'leather strap', pryz: 'rubber strap', spona: 'buckle', box: 'box', papiry: 'papers' },
    component: 'Component',
    tg: 'How it runs now', tgIntake: 'How it ran when it arrived', tgNote: 'Measured on a timegrapher — a device that listens to every tick.',
    rateAhead: (s: string) => `It gains about <b>${s}</b> a day`, rateBehind: (s: string) => `It loses about <b>${s}</b> a day`, rateSpot: 'It keeps <b>practically exact time</b>',
    sec: (n: number) => `${n} second${n === 1 ? '' : 's'}`,
    ampLabel: 'Balance swing', ampGood: 'strong and healthy', ampOk: 'good', ampLow: 'on the lower side',
    beLabel: 'Tick evenness', beGood: 'very even', beOk: 'even', beLow: 'slightly uneven',
    rateLabel: 'Accuracy', before: 'before', after: 'now', perDay: 's/day',
    beforeAfter: (b: string, a: string) => `Before service ${b}, now ${a}.`,
    positions: (n: number) => `measured in ${n} position${n === 1 ? '' : 's'}`,
    tableTitle: 'Details by position', position: 'Position', rate: 's/day', amp: 'Swing', be: 'Beat error',
    pos: { DU: 'Dial up', DD: 'Dial down', '3H': 'Crown right', '6H': 'Crown down', '9H': 'Crown left', '12H': 'Crown up' } as Record<string, string>,
    offer: 'What you approved', item: 'Item', qty: 'Qty', price: 'Amount', total: 'Total', labour: 'work', part: 'part',
    offerApproved: (v: number, d: string) => `version ${v}, approved ${d}`,
    care: 'Looking after it',
    careItems: [
      'Wind it gently every day, ideally in the morning, until you feel resistance — never force it.',
      'Keep it away from water, magnets (speakers, phone cases with magnets) and hard knocks.',
      'A mechanical watch likes a service roughly every 5 years — we are happy to see it again.',
    ],
    warranty: '12-month warranty on the movement and its regulation. Water resistance is guaranteed only if it was explicitly tested.',
    thanks: 'Thank you for trusting us with your watch.', role: 'watchmaker, Aurivon Atelier',
    footer: 'Aurivon Atelier · Czech Republic', print: 'Print / Save PDF',
  },
  cs: {
    htmlTitle: 'Servisní záznam', atelier: 'Hodinářský ateliér', kicker: 'Vaše hodinky po servisu',
    hello: (name: string) => `Dobrý den, ${name}, tady je přehled všeho, co jsme na vašich hodinkách udělali.`,
    helloAnon: 'Tady je přehled všeho, co jsme na těchto hodinkách udělali.',
    reference: 'Číslo záznamu', received: 'Převzato', finished: 'Hotovo',
    client: 'Majitel', serial: 'Výrobní číslo', caliber: 'Strojek', beatRate: 'Frekvence', year: 'Rok výroby', case: 'Pouzdro',
    service: 'Co jsme udělali', condition: 'V jakém stavu přišly', intake: 'Při převzetí jsme si všimli', parts: 'Nové díly', accessories: 'Přišly s', watchOnly: 'Jen hodinky',
    findings: { vlas: 'jemné vlasové škrábance', vrypy: 'hlubší rýhy', cifernik: 'opotřebený ciferník', sklo: 'poškozené sklíčko', lumi: 'chybějící svítící hmota' },
    acc: { tah: 'kovový tah', kuze: 'kožený řemínek', pryz: 'pryžový řemínek', spona: 'spona', box: 'krabička', papiry: 'dokumenty' },
    component: 'Součástka',
    tg: 'Jak teď jdou', tgIntake: 'Jak šly, když přišly', tgNote: 'Měřeno na vibrografu — přístroji, který poslouchá každý tik strojku.',
    rateAhead: (s: string) => `za den se předběhnou zhruba o <b>${s}</b>`, rateBehind: (s: string) => `za den se opozdí zhruba o <b>${s}</b>`, rateSpot: 'jdou <b>prakticky přesně</b>',
    sec: (n: number) => `${n} ${n === 1 ? 'sekundu' : n >= 2 && n <= 4 ? 'sekundy' : 'sekund'}`,
    ampLabel: 'Rozkmit setrvačky', ampGood: 'silný a zdravý', ampOk: 'dobrý', ampLow: 'spíš slabší',
    beLabel: 'Pravidelnost tikání', beGood: 'velmi rovnoměrné', beOk: 'rovnoměrné', beLow: 'mírně nerovnoměrné',
    rateLabel: 'Přesnost', before: 'před', after: 'teď', perDay: 's/den',
    beforeAfter: (b: string, a: string) => `Před servisem ${b}, teď ${a}.`,
    positions: (n: number) => `měřeno v ${n} ${n === 1 ? 'poloze' : 'polohách'}`,
    tableTitle: 'Podrobně po polohách', position: 'Poloha', rate: 's/den', amp: 'Rozkmit', be: 'Chyba úderu',
    pos: { DU: 'Ciferníkem nahoru', DD: 'Ciferníkem dolů', '3H': 'Korunkou vpravo', '6H': 'Korunkou dolů', '9H': 'Korunkou vlevo', '12H': 'Korunkou nahoru' } as Record<string, string>,
    offer: 'Co jste schválili', item: 'Položka', qty: 'Ks', price: 'Částka', total: 'Celkem', labour: 'práce', part: 'díl',
    offerApproved: (v: number, d: string) => `verze ${v}, schváleno ${d}`,
    care: 'Jak se o ně starat',
    careItems: [
      'Natahujte je jemně každý den, nejlépe ráno, dokud neucítíte odpor — nikdy na sílu.',
      'Chraňte je před vodou, magnety (reproduktory, magnetické obaly telefonů) a tvrdými nárazy.',
      'Mechanické hodinky ocení servis zhruba jednou za 5 let — rádi je zase uvidíme.',
    ],
    warranty: 'Na strojek a jeho seřízení dáváme záruku 12 měsíců. Vodotěsnost platí, jen pokud byla výslovně testována.',
    thanks: 'Děkujeme, že jste nám hodinky svěřili.', role: 'hodinář, Aurivon Atelier',
    footer: 'Aurivon Atelier · Česká republika', print: 'Tisk / Uložit PDF',
  },
};
type T = typeof TEXTS.en;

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

// ── Kontext a stavební kameny šablony ────────────────────────────────────────

type Ctx = {
  order: ProtocolOrder;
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

/** Karta s nadpisem; bez obsahu se nevypíše. */
const card = (title: string, body: string, note = '', extraClass = '') =>
  body.trim() ? `<section class="card ${extraClass}"><div class="card-head"><h2>${title}</h2>${note ? `<span class="note">${note}</span>` : ''}</div>${body}</section>` : '';

const list = (items: (string | false | null | undefined)[]) =>
  (items.filter(Boolean) as string[]).map(s => s.trim()).filter(Boolean);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Lidská věta o přesnosti z naměřeného průměru (nic se nedomýšlí — jen převod čísla do slov). */
function rateSentence(t: T, r: number): string {
  const s = Math.round(Math.abs(r));
  if (s === 0) return t.rateSpot;
  return r > 0 ? t.rateAhead(t.sec(s)) : t.rateBehind(t.sec(s));
}
const ampWord = (t: T, a: number) => (a >= 250 ? t.ampGood : a >= 200 ? t.ampOk : t.ampLow);
const beWord = (t: T, b: number) => (b <= 0.5 ? t.beGood : b <= 1.0 ? t.beOk : t.beLow);

/** Ukazatel −30…+30 s/den se značkou naměřené hodnoty (a slabší značkou „před"). */
function rateGauge(r: number, before: number | null): string {
  const pos = (v: number) => Math.max(2, Math.min(98, 50 + (v / 30) * 48));
  return `<div class="gauge"><div class="zone"></div><div class="mid"></div>${
    before !== null ? `<div class="mark before" style="left:${pos(before)}%"></div>` : ''
  }<div class="mark" style="left:${pos(r)}%"></div></div><div class="gauge-scale"><span>−30</span><span>0</span><span>+30</span></div>`;
}

// ── Moduly (pořadí = pořadí v záznamu) ───────────────────────────────────────

/** Hlavička: hodinky, oslovení, data převzetí / dokončení a údaje o hodinkách. */
function moduleHero(c: Ctx): string {
  const o = c.order, t = c.t;
  const client = o.zakaznik?.jmeno?.trim();
  // Interní zákazník pro flipy / neznámý zákazník se neoslovuje.
  const realClient = client && !/^(neznámý|unknown)|intern/i.test(client) ? client : '';
  const facts = [
    [t.caliber, c.caliber],
    [t.beatRate, detectBeatRate(o.znacka, o.kalibr, o.model, c.lang)],
    [t.year, extractProductionYear(o)],
    [t.case, o.material_pouzdra?.trim() || ''],
    [t.serial, o.serial_number?.trim() || ''],
    [t.received, formatDate(o.prijato_kdy)],
    [t.finished, formatDate(o.dokonceno_kdy)],
  ].filter(([, v]) => v);
  return `<div class="hero">
    <div class="kicker">${t.kicker}</div>
    <h1>${escapeHtml(c.watchTitle)}</h1>
    <p class="hello">${realClient ? escapeHtml(t.hello(realClient.split(/\s+/)[0])) : t.helloAnon}</p>
    ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div class="fact"><span>${k}</span><b>${escapeHtml(v)}</b></div>`).join('')}</div>` : ''}
  </div>`;
}

/** Co jsme udělali — výhradně to, co hodinář zapsal do diagnostiky. */
function moduleService(c: Ctx): string {
  const steps = (c.order.diagnostika || '')
    .split(/[\n;]+|(?<=\.)\s+/)
    .map(s => s.trim().replace(/^[-•*\d.)\s]+(?=\S)/, '').trim())
    .filter(s => s.length > 2)
    .slice(0, 12);
  if (!steps.length) return '';
  return card(c.t.service, `<ol class="steps">${steps.map((s, i) => `<li><span class="dot">${i + 1}</span><span>${escapeHtml(cap(s))}</span></li>`).join('')}</ol>`);
}

/** Jak teď jdou — velká lidská věta, ukazatel přesnosti, rozkmit a pravidelnost slovy, detail po polohách. */
function moduleTimegrapher(c: Ctx): string {
  const t = c.t, L = c.lang;
  const main = c.tgOut.length ? c.tgOut : c.tgIn;
  if (!main.length) return '';
  const compare = c.tgOut.length > 0 && c.tgIn.length > 0;
  const r = avg(main.map(x => x.d)), a = avg(main.map(x => x.a)), b = avg(main.map(x => x.b));
  const rBefore = compare ? avg(c.tgIn.map(x => x.d)) : null;

  const headline = r !== null
    ? `<p class="big">${cap(rateSentence(t, r))}.</p>${rateGauge(r, rBefore)}`
    : '';
  const ba = compare && r !== null && rBefore !== null
    ? `<p class="ba">${t.beforeAfter(`${fmtN(L, rBefore, 1, true)} ${t.perDay}`, `${fmtN(L, r, 1, true)} ${t.perDay}`)}</p>` : '';

  const tile = (label: string, value: string, word: string) =>
    `<div class="tile"><span>${label}</span><b>${value}</b><em>${word}</em></div>`;
  const tiles = [
    r !== null ? tile(t.rateLabel, `${fmtN(L, r, 1, true)} ${t.perDay}`, t.positions(main.length)) : '',
    a !== null ? tile(t.ampLabel, fmtAmp(a), ampWord(t, a)) : '',
    b !== null ? tile(t.beLabel, `${fmtN(L, b, 1)} ms`, beWord(t, b)) : '',
  ].filter(Boolean).join('');

  // Detail po polohách — jen sloupce, které jsou opravdu naměřené.
  const has = (rs: TimegrapherReading[], k: 'd' | 'a' | 'b') => rs.some(x => x[k] !== null);
  const cols = (['d', 'a', 'b'] as const).filter(k => has(main, k));
  const head: Record<string, string> = { d: t.rate, a: t.amp, b: t.be };
  const cell = (x: TimegrapherReading | undefined, k: 'd' | 'a' | 'b') =>
    !x ? '' : k === 'd' ? fmtN(L, x.d, 1, true) : k === 'a' ? fmtAmp(x.a) : fmtN(L, x.b, 1);
  const before = (pos: string, k: 'd' | 'a' | 'b') => {
    const v = compare ? cell(c.tgIn.find(x => x.pos === pos), k) : '';
    return v ? `<small>${t.before} ${v}</small>` : '';
  };
  const table = main.length > 1 || compare
    ? `<details open><summary>${t.tableTitle}</summary><table><thead><tr><th>${t.position}</th>${cols.map(k => `<th>${head[k]}</th>`).join('')}</tr></thead><tbody>${
        sortPositions(main).map(x => `<tr><td class="pos">${t.pos[x.pos] ?? escapeHtml(x.pos)}</td>${cols.map(k => `<td>${cell(x, k)}${before(x.pos, k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table></details>`
    : '';

  return card(c.tgOut.length ? t.tg : t.tgIntake, `${headline}${ba}${tiles ? `<div class="tiles">${tiles}</div>` : ''}${table}<p class="fine">${t.tgNote}</p>`, '', 'tg');
}

/** V jakém stavu přišly, nové díly, příslušenství — jen řádky s daty. */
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
  const chips = (label: string, items: string[]) =>
    items.length ? `<div class="chips-row"><span class="lbl">${label}</span><div class="chips">${items.map(i => `<span class="chip">${escapeHtml(i)}</span>`).join('')}</div></div>` : '';
  return card(t.condition, [
    chips(t.intake, intake),
    chips(t.parts, parts),
    chips(t.accessories, accessories.length ? accessories : o.prisl_nic ? [t.watchOnly] : []),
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
    return `<tr><td class="pos">${escapeHtml(i.popis)} <small>${i.typ === 'dil' ? t.part : t.labour}${q !== 1 ? ` · ${fmtN(L, q, Number.isInteger(q) ? 0 : 2)}×` : ''}</small></td><td class="amt">${money(q * p)}</td></tr>`;
  }).join('');
  const table = `<table class="offer"><tbody>${rows}<tr class="total"><td class="pos">${t.total}</td><td class="amt">${money(o.cena_celkem)}</td></tr></tbody></table>`;
  return card(t.offer, table, escapeHtml(t.offerApproved(o.verze, formatDate(o.rozhodnuto_kdy))));
}

/** Péče a záruka — pevný text šablony (nejsou to data zakázky). */
function moduleCare(c: Ctx): string {
  const t = c.t;
  return card(t.care, `<ul class="care">${t.careItems.map(i => `<li>${i}</li>`).join('')}</ul><p class="fine">${t.warranty}</p>`, '', 'care-card');
}

function moduleSignature(c: Ctx): string {
  const t = c.t;
  return `<div class="sign"><p>${t.thanks}</p><div class="who"><span class="script">Jiří Podolský</span><span>${t.role}</span></div></div>`;
}

/** Moduly těla záznamu v pořadí. Blok bez dat vrátí '' a v záznamu není. */
const MODULES: ((c: Ctx) => string)[] = [
  moduleHero,
  moduleService,
  moduleTimegrapher,
  moduleCondition,
  moduleOffer,
  moduleCare,
  moduleSignature,
];

export function buildProtocolHtml(order: ProtocolOrder, lang: ProtocolLang = 'en', opts: { autoPrint?: boolean } = {}): string {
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
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600&family=Caveat:wght@500&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 10mm 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  :root { --ink: #23201b; --muted: #7a7266; --line: #e8e1d5; --paper: #fffdf9; --bg: #f3ede3; --gold: #a8803f; --gold-soft: #f4ead8; --ok: #3f7d5a; }
  html, body { margin: 0; }
  body { font-family: Inter, "Segoe UI", Helvetica, Arial, sans-serif; color: var(--ink); background: var(--bg); font-size: 13px; line-height: 1.55; }
  .serif, h1, h2, .big { font-family: Fraunces, Georgia, "Times New Roman", serif; }
  .page { max-width: 760px; margin: 28px auto; background: var(--paper); border-radius: 22px; padding: 36px 40px 28px;
          box-shadow: 0 1px 0 rgba(0,0,0,.04), 0 24px 60px -30px rgba(60,40,10,.35); }
  @media screen and (max-width: 640px) { .page { margin: 0; border-radius: 0; padding: 22px 16px; } .tiles { grid-template-columns: 1fr !important; } h1 { font-size: 30px !important; } }
  @media print { body { background: #fff; } .page { margin: 0 auto; box-shadow: none; border-radius: 0; padding: 0 14mm; max-width: none; } .no-print { display: none !important; } .card, .sign, .hero { break-inside: avoid; } details > summary { list-style: none; } }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 18px; border-bottom: 1px dashed var(--line); }
  .brand { font-family: Fraunces, Georgia, serif; font-size: 20px; letter-spacing: .3em; }
  .brand small { display: block; font-family: Inter, sans-serif; font-size: 10px; letter-spacing: .14em; color: var(--muted); text-transform: uppercase; margin-top: 2px; }
  .ref { font-size: 11px; color: var(--muted); text-align: right; } .ref b { display: block; color: var(--ink); font-size: 13px; font-variant-numeric: tabular-nums; }
  .hero { padding: 26px 0 8px; }
  .kicker { display: inline-block; background: var(--gold-soft); color: var(--gold); font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 99px; }
  h1 { font-size: 38px; line-height: 1.08; font-weight: 600; margin: 12px 0 8px; }
  .hello { color: var(--muted); font-size: 14px; margin: 0 0 16px; max-width: 520px; }
  .facts { display: flex; flex-wrap: wrap; gap: 8px; }
  .fact { border: 1px solid var(--line); border-radius: 12px; padding: 7px 12px; display: flex; flex-direction: column; min-width: 92px; }
  .fact span { font-size: 10px; color: var(--muted); } .fact b { font-weight: 600; font-size: 12.5px; font-variant-numeric: tabular-nums; }
  .card { margin-top: 18px; border: 1px solid var(--line); border-radius: 18px; padding: 18px 20px; background: #fff; }
  .card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 10px; }
  h2 { font-size: 19px; font-weight: 600; margin: 0; } .note { font-size: 11px; color: var(--muted); text-align: right; }
  .steps { list-style: none; padding: 0; margin: 0; } .steps li { display: flex; gap: 12px; align-items: flex-start; padding: 6px 0; }
  .dot { flex-shrink: 0; width: 24px; height: 24px; border-radius: 50%; background: var(--gold-soft); color: var(--gold); font-weight: 600; font-size: 11.5px; display: flex; align-items: center; justify-content: center; margin-top: -1px; }
  .tg { background: linear-gradient(180deg, #fff 0%, #fffaf1 100%); }
  .big { font-size: 22px; line-height: 1.3; margin: 2px 0 12px; } .big b { color: var(--gold); font-weight: 600; }
  .gauge { position: relative; height: 10px; border-radius: 99px; background: linear-gradient(90deg, #f1d9cf, #f6efe2 30%, #e3efe6 42%, #e3efe6 58%, #f6efe2 70%, #f1d9cf); }
  .gauge .mid { position: absolute; left: 50%; top: -3px; bottom: -3px; width: 1px; background: var(--muted); opacity: .5; }
  .gauge .mark { position: absolute; top: 50%; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; background: var(--ink); border: 3px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,.3); }
  .gauge .mark.before { background: #fff; border: 2px dashed var(--muted); box-shadow: none; width: 14px; height: 14px; margin: -7px 0 0 -7px; }
  .gauge-scale { display: flex; justify-content: space-between; font-size: 10px; color: var(--muted); margin-top: 4px; font-variant-numeric: tabular-nums; }
  .ba { font-size: 12.5px; color: var(--ok); font-weight: 500; margin: 8px 0 0; }
  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 16px; }
  .tile { border-radius: 14px; background: var(--paper); border: 1px solid var(--line); padding: 10px 12px; display: flex; flex-direction: column; }
  .tile span { font-size: 10.5px; color: var(--muted); } .tile b { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; margin: 2px 0; } .tile em { font-style: normal; font-size: 11.5px; color: var(--ok); }
  details { margin-top: 14px; } summary { cursor: pointer; font-size: 12px; font-weight: 500; color: var(--muted); }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; font-variant-numeric: tabular-nums; }
  th { font-weight: 500; font-size: 10.5px; color: var(--muted); text-align: center; padding: 4px; border-bottom: 1px solid var(--line); }
  td { text-align: center; padding: 6px 4px; border-bottom: 1px solid #f3eee6; } td small { display: block; font-size: 10px; color: var(--muted); }
  td.pos, th:first-child { text-align: left; }
  table.offer td.pos small { display: inline; } table.offer .amt { text-align: right; white-space: nowrap; }
  table.offer tr.total td { border-bottom: 0; border-top: 1px solid var(--ink); font-weight: 600; padding-top: 8px; }
  .chips-row { display: flex; gap: 12px; padding: 6px 0; align-items: baseline; } .chips-row + .chips-row { border-top: 1px dashed var(--line); }
  .lbl { width: 150px; flex-shrink: 0; font-size: 11.5px; color: var(--muted); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; } .chip { background: var(--paper); border: 1px solid var(--line); border-radius: 99px; padding: 2px 10px; font-size: 12px; }
  @media screen and (max-width: 640px) { .chips-row { flex-direction: column; gap: 4px; } .lbl { width: auto; } }
  .care { margin: 0; padding-left: 18px; } .care li { margin: 4px 0; }
  .fine { font-size: 11px; color: var(--muted); margin: 12px 0 0; }
  .sign { margin-top: 26px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
  .sign p { margin: 0; font-family: Fraunces, Georgia, serif; font-size: 16px; }
  .who { text-align: right; } .who span { display: block; font-size: 11px; color: var(--muted); }
  .who .script { font-family: Caveat, "Segoe Script", cursive; font-size: 28px; color: var(--ink); line-height: 1; }
  footer { margin-top: 24px; padding-top: 14px; border-top: 1px dashed var(--line); font-size: 10.5px; color: var(--muted); display: flex; justify-content: space-between; }
  .print { position: fixed; right: 20px; bottom: 20px; background: var(--ink); color: #fff; border: 0; font: 500 12px Inter, sans-serif; padding: 12px 18px; border-radius: 99px; cursor: pointer; box-shadow: 0 8px 20px -8px rgba(0,0,0,.5); }
</style>
</head>
<body>
<div class="page">
  <div class="top">
    <div class="brand">AURIVON<small>${t.atelier}</small></div>
    <div class="ref">${t.reference}<b>${ctx.refCode}</b></div>
  </div>

  ${body}

  <footer><span>${t.footer}</span><span>${ctx.refCode}</span></footer>
</div>
<button class="print no-print" onclick="window.print()">${t.print}</button>
${autoPrint}
</body>
</html>`;
}
