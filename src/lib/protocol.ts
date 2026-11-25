/**
 * Aurivon — servisní záznam pro zákazníka (obrazovka i tisk / PDF), česky nebo anglicky.
 *
 * Psaný pro běžné lidi, ne pro hodináře: „příběh" hodinek od převzetí po předání.
 *  - fotka hodinek (a strojku, je-li), cesta dílnou z natáčení / dílů / měření, poznámka hodináře,
 *  - měření z vibrografu převedené do vět a slov („za den se předběhnou zhruba o 2 sekundy", „silný chod");
 *    syrová čísla po polohách jen v zavřeném bloku „Pro zvídavé" (a ne v tisku),
 *  - zajímavost o tikání jen u kalibrů, jejichž frekvenci známe s jistotou,
 *  - záruka jako razítko s datem, péče s ikonkami, podpis.
 * Modulární: každý blok vrátí '' když k němu nejsou data; uvnitř se vypíše jen to, co je vyplněné.
 * Zásady: žádná vymyšlená data (kroky dílny jen z toho, co se opravdu stalo), styly inline, vše escapované.
 */
import type { Dil, Fotka, Nabidka, Zakazka, ZakazkaDil, Zakaznik } from '@/generated/prisma/client';

export type ProtocolOrder = Zakazka & {
  zakaznik?: Zakaznik | null;
  dily?: (ZakazkaDil & { dil: Dil | null })[];
  /** Schválené nabídky (stačí poslední) — blok „Co jste schválili" se vypíše, jen když existuje. */
  nabidky?: Nabidka[];
  /** Fotky zakázky (titulní / ciferník / strojek…) — bez nich se ukáže kreslený ciferník. */
  fotky?: Pick<Fotka, 'url_cesta' | 'typ' | 'orderIndex'>[];
  /** Natáčení z dílny — jejich názvy (Demontáž, Čištění…) jsou skutečné kroky servisu. */
  zaznamy?: { nazev: string | null }[];
  /** Oslovení v 5. pádě od AI (Ado); '' = jméno není osobní → pozdrav bez jména; undefined = křestní jméno. */
  osloveni?: string | null;
};

export type ProtocolLang = 'cs' | 'en';
export const parseProtocolLang = (v: unknown): ProtocolLang => (v === 'en' ? 'en' : 'cs');

const TEXTS = {
  en: {
    htmlTitle: 'Service record', atelier: 'Watchmaking atelier', kicker: 'Back from the workshop',
    hello: (name: string) => `Hello ${name}, your watch is back in shape. Here is its little story from our workbench.`,
    helloAnon: 'This watch is back in shape. Here is its little story from our workbench.',
    movement: 'Movement', daysIn: (n: number) => `${n} day${n === 1 ? '' : 's'} in the workshop`,
    journey: 'Its journey through the workshop',
    jIn: (d: string) => `We took it in${d ? ` · ${d}` : ''}`, jOut: (d: string) => `Ready for you${d ? ` · ${d}` : ''}`,
    steps: {
      demontaz: 'We carefully took the movement apart', cisteni: 'Every tiny part was cleaned',
      olejovani: 'We oiled it where it needs it', montaz: 'Put back together piece by piece',
      regulace: 'Fine-tuned for accuracy', measured: 'Checked its accuracy on a timegrapher',
      parts: (p: string) => `New parts: ${p}`,
    },
    note: 'A note from the watchmaker',
    inside: 'Up close', insideNote: 'A detail photographed in our workshop.',
    tg: 'How it runs now', tgIntake: 'How it ran when it arrived',
    verdictGreat: 'In excellent shape', verdictGood: 'In good shape',
    rateAhead: (s: string) => `It gains about <b>${s}</b> a day`, rateBehind: (s: string) => `It loses about <b>${s}</b> a day`, rateSpot: 'It keeps <b>practically perfect time</b>',
    sec: (n: number) => `${n} second${n === 1 ? '' : 's'}`,
    slow: 'slow', exact: 'spot on', fast: 'fast',
    before: (s: string) => `Before the service: ${s}.`,
    beforeAhead: (s: string) => `it gained about ${s} a day`, beforeBehind: (s: string) => `it lost about ${s} a day`, beforeSpot: 'it kept time',
    power: 'Strength', powerGood: 'strong and healthy', powerOk: 'good', powerLow: 'gentle',
    even: 'Ticking', evenGood: 'beautifully even', evenOk: 'even', evenLow: 'a touch uneven',
    accuracy: 'Accuracy', accGreat: 'excellent', accGood: 'good', accOk: 'decent', accLow: 'relaxed',
    curious: (n: number) => `For the curious: measurements in ${n} position${n === 1 ? '' : 's'}`,
    position: 'Position', rate: 's/day', amp: 'Amplitude', be: 'Beat error',
    pos: { DU: 'Dial up', DD: 'Dial down', '3H': 'Crown right', '6H': 'Crown down', '9H': 'Crown left', '12H': 'Crown up' } as Record<string, string>,
    funTitle: 'Did you know?',
    fun: (perSec: number, perDay: string, perYear: string) => `Your watch ticks <b>${perSec}× every second</b> — about <b>${perDay}</b> ticks a day and more than <b>${perYear}</b> a year. All by a tiny spring you wind with your fingers.`,
    million: (n: number) => `${n} million`,
    arrived: 'How it came to us', noticed: 'We noticed', cameWith: 'It came with', watchOnly: 'just the watch',
    findings: { vlas: 'fine hairline scratches', vrypy: 'deeper scratches', cifernik: 'dial wear', sklo: 'crystal damage', lumi: 'missing lume' },
    acc: { tah: 'metal bracelet', kuze: 'leather strap', pryz: 'rubber strap', spona: 'buckle', box: 'box', papiry: 'papers' },
    component: 'part',
    offer: 'What you approved', total: 'Total', labour: 'work', part: 'part',
    offerApproved: (v: number, d: string) => `version ${v}, approved ${d}`,
    care: 'Looking after it',
    careItems: [
      ['wind', 'Wind it gently every morning until you feel resistance — never force it.'],
      ['water', 'Keep it dry: no showers, swimming or washing up.'],
      ['magnet', 'Keep it away from magnets — speakers, tablets, magnetic phone cases.'],
      ['calendar', 'A mechanical watch loves a service about every 5 years.'],
    ] as [string, string][],
    warrantyTitle: 'Warranty', warrantyMonths: '12 months', warrantyUntil: (d: string) => `until ${d}`,
    warrantyNote: 'Covers the movement and its regulation. Water resistance only if it was explicitly tested.',
    thanks: 'Thank you for trusting us with your watch. Wear it in good health.', role: 'watchmaker, Aurivon Atelier',
    serial: 'Serial no.', record: 'Record', footer: 'Aurivon Atelier · Czech Republic', print: 'Print / Save PDF',
  },
  cs: {
    htmlTitle: 'Servisní záznam', atelier: 'Hodinářský ateliér', kicker: 'Zpátky z dílny',
    hello: (name: string) => `Dobrý den, ${name}, vaše hodinky jsou zase ve formě. Tady je jejich malý příběh z našeho ponku.`,
    helloAnon: 'Tyhle hodinky jsou zase ve formě. Tady je jejich malý příběh z našeho ponku.',
    movement: 'Strojek', daysIn: (n: number) => `${n} ${n === 1 ? 'den' : n >= 2 && n <= 4 ? 'dny' : 'dní'} v dílně`,
    journey: 'Jejich cesta dílnou',
    jIn: (d: string) => `Převzali jsme je${d ? ` · ${d}` : ''}`, jOut: (d: string) => `Připravené pro vás${d ? ` · ${d}` : ''}`,
    steps: {
      demontaz: 'Strojek jsme opatrně rozebrali', cisteni: 'Každou součástku jsme vyčistili',
      olejovani: 'Naolejovali jsme místa, která to potřebují', montaz: 'Kousek po kousku jsme je znovu složili',
      regulace: 'Seřídili jsme je na přesnost', measured: 'Přesnost jsme ověřili na vibrografu',
      parts: (p: string) => `Nové díly: ${p}`,
    },
    note: 'Poznámka hodináře',
    inside: 'Zblízka', insideNote: 'Detail vyfocený u nás v dílně.',
    tg: 'Jak teď jdou', tgIntake: 'Jak šly, když přišly',
    verdictGreat: 'Ve výborné kondici', verdictGood: 'V dobré kondici',
    rateAhead: (s: string) => `Za den se předběhnou zhruba o <b>${s}</b>`, rateBehind: (s: string) => `Za den se opozdí zhruba o <b>${s}</b>`, rateSpot: 'Jdou <b>prakticky přesně</b>',
    sec: (n: number) => `${n} ${n === 1 ? 'sekundu' : n >= 2 && n <= 4 ? 'sekundy' : 'sekund'}`,
    slow: 'zpožďují se', exact: 'přesně', fast: 'předbíhají se',
    before: (s: string) => `Před servisem ${s}.`,
    beforeAhead: (s: string) => `se za den předbíhaly asi o ${s}`, beforeBehind: (s: string) => `se za den zpožďovaly asi o ${s}`, beforeSpot: 'šly přesně',
    power: 'Síla chodu', powerGood: 'silná a zdravá', powerOk: 'dobrá', powerLow: 'jemnější',
    even: 'Tikání', evenGood: 'krásně rovnoměrné', evenOk: 'rovnoměrné', evenLow: 'trochu nerovnoměrné',
    accuracy: 'Přesnost', accGreat: 'výborná', accGood: 'dobrá', accOk: 'slušná', accLow: 'volnější',
    curious: (n: number) => `Pro zvídavé: měření v ${n} ${n === 1 ? 'poloze' : 'polohách'}`,
    position: 'Poloha', rate: 's/den', amp: 'Rozkmit', be: 'Chyba úderu',
    pos: { DU: 'Ciferníkem nahoru', DD: 'Ciferníkem dolů', '3H': 'Korunkou vpravo', '6H': 'Korunkou dolů', '9H': 'Korunkou vlevo', '12H': 'Korunkou nahoru' } as Record<string, string>,
    funTitle: 'Věděli jste?',
    fun: (perSec: number, perDay: string, perYear: string) => `Vaše hodinky tiknou <b>${perSec}× za sekundu</b> — to je asi <b>${perDay}</b> tiků denně a přes <b>${perYear}</b> za rok. A pohání je jen drobná pružina, kterou natáhnete prsty.`,
    million: (n: number) => `${n} milionů`,
    arrived: 'Jak k nám přišly', noticed: 'Všimli jsme si', cameWith: 'Přišly s', watchOnly: 'jen hodinky',
    findings: { vlas: 'jemné vlasové škrábance', vrypy: 'hlubší rýhy', cifernik: 'opotřebený ciferník', sklo: 'poškozené sklíčko', lumi: 'chybějící svítící hmota' },
    acc: { tah: 'kovový tah', kuze: 'kožený řemínek', pryz: 'pryžový řemínek', spona: 'spona', box: 'krabička', papiry: 'dokumenty' },
    component: 'díl',
    offer: 'Co jste schválili', total: 'Celkem', labour: 'práce', part: 'díl',
    offerApproved: (v: number, d: string) => `verze ${v}, schváleno ${d}`,
    care: 'Jak se o ně starat',
    careItems: [
      ['wind', 'Každé ráno je jemně natáhněte, dokud neucítíte odpor — nikdy na sílu.'],
      ['water', 'Držte je v suchu: ne do sprchy, bazénu ani k mytí nádobí.'],
      ['magnet', 'Dál od magnetů — reproduktory, tablety, magnetické obaly telefonů.'],
      ['calendar', 'Mechanické hodinky ocení servis zhruba jednou za 5 let.'],
    ] as [string, string][],
    warrantyTitle: 'Záruka', warrantyMonths: '12 měsíců', warrantyUntil: (d: string) => `do ${d}`,
    warrantyNote: 'Na strojek a jeho seřízení. Vodotěsnost platí, jen pokud byla výslovně testována.',
    thanks: 'Děkujeme, že jste nám hodinky svěřili. Ať vám dlouho dělají radost.', role: 'hodinář, Aurivon Atelier',
    serial: 'Výrobní číslo', record: 'Záznam', footer: 'Aurivon Atelier · Česká republika', print: 'Tisk / Uložit PDF',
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

function formatDate(d: Date | string | null | undefined, lang: ProtocolLang = 'cs'): string {
  if (!d) return '';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '';
  return lang === 'cs'
    ? `${date.getDate()}. ${date.getMonth() + 1}. ${date.getFullYear()}`
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Frekvence (půlkmity za hodinu) jen u kalibrů, které známe s jistotou. Jinak null. */
function detectBeatRate(brand: string | null, kalibr: string | null, model: string | null): number | null {
  const text = `${brand || ''} ${kalibr || ''} ${model || ''}`.toLowerCase();
  if (/36[\s,.]?000|el primero|\b4520\b|\b6159\b/.test(text)) return 36000;
  if (/18[\s,.]?000|\bprim\b|\bcal\.?\s*(50|52|55|57|66|68)\b|\b68\.[34]\b|\b66\.4\b/.test(text)) return 18000;
  if (/21[\s,.]?600|\b7s26\b|\bnh3[56]\b|\b4r3[56]\b|\b7009\b|\b6309\b/.test(text)) return 21600;
  if (/28[\s,.]?800|\beta\s?28\d\d\b|\bsw\s?200\b/.test(text)) return 28800;
  return null;
}

/** Automat s jistotou (označení nebo známý kalibr); jinak false. */
function isAutomatic(o: { kalibr: string | null; model: string | null }): boolean {
  return /automat|\b7s26\b|\bnh3[56]\b|\b4r3[56]\b|\b7009\b|\b6309\b|\b5626\b|\b282[48]\b|\bsw\s?200\b/i.test(`${o.kalibr || ''} ${o.model || ''}`);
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

// ── Kontext a stavební kameny ────────────────────────────────────────────────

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

const fmtN = (lang: ProtocolLang, n: number | null, digits: number, signed = false) => {
  if (n === null) return '';
  const s = (signed && n > 0 ? '+' : '') + n.toFixed(digits);
  return lang === 'cs' ? s.replace('.', ',').replace('-', '−') : s;
};
const fmtInt = (lang: ProtocolLang, n: number) => n.toLocaleString(lang === 'cs' ? 'cs-CZ' : 'en-GB');

/** Karta s ikonou a nadpisem; bez obsahu se nevypíše. */
const card = (icon: string, title: string, body: string, note = '', extraClass = '') =>
  body.trim() ? `<section class="card ${extraClass}"><div class="card-head"><h2>${icon ? `<span class="ic">${ICONS[icon] ?? ''}</span>` : ''}${title}</h2>${note ? `<span class="note">${note}</span>` : ''}</div>${body}</section>` : '';

const list = (items: (string | false | null | undefined)[]) =>
  (items.filter(Boolean) as string[]).map(s => s.trim()).filter(Boolean);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Jednoduché čárové ikonky (stroke = currentColor).
const svg = (d: string) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS: Record<string, string> = {
  route: svg('<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7"/>'),
  pulse: svg('<path d="M3 12h4l2-6 4 12 2-6h6"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  box: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
  heart: svg('<path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z"/>'),
  spark: svg('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>'),
  receipt: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  wind: svg('<circle cx="12" cy="12" r="7"/><path d="M12 8v4l2.5 2.5"/><path d="M19 12h2"/>'),
  water: svg('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/><path d="M4 4l16 16"/>'),
  magnet: svg('<path d="M6 3v8a6 6 0 0 0 12 0V3"/><path d="M6 7h4M14 7h4"/><path d="M10 3v8a2 2 0 0 0 4 0V3"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
};

/** Kreslený ciferník (když chybí fotka) — ručky ve 10:10, jen dekorace. */
const DIAL_SVG = `<svg viewBox="0 0 200 200" class="dial" aria-hidden="true">
  <circle cx="100" cy="100" r="92" fill="#fbf6ec" stroke="#d9c7a3" stroke-width="6"/>
  <circle cx="100" cy="100" r="80" fill="none" stroke="#efe5d2" stroke-width="1"/>
  ${Array.from({ length: 60 }, (_, i) => {
    const a = (i * 6 * Math.PI) / 180, big = i % 5 === 0, r1 = big ? 70 : 75;
    return `<line x1="${(100 + r1 * Math.sin(a)).toFixed(1)}" y1="${(100 - r1 * Math.cos(a)).toFixed(1)}" x2="${(100 + 80 * Math.sin(a)).toFixed(1)}" y2="${(100 - 80 * Math.cos(a)).toFixed(1)}" stroke="${big ? '#a8803f' : '#cbb994'}" stroke-width="${big ? 2.6 : 1}" stroke-linecap="round"/>`;
  }).join('')}
  <line x1="100" y1="100" x2="62" y2="78" stroke="#23201b" stroke-width="5" stroke-linecap="round"/>
  <line x1="100" y1="100" x2="148" y2="68" stroke="#23201b" stroke-width="3.5" stroke-linecap="round"/>
  <line x1="100" y1="112" x2="100" y2="34" stroke="#a8803f" stroke-width="1.4" stroke-linecap="round"/>
  <circle cx="100" cy="100" r="5" fill="#a8803f"/>
</svg>`;

function rateSentence(t: T, r: number): string {
  const s = Math.round(Math.abs(r));
  if (s === 0) return t.rateSpot;
  return r > 0 ? t.rateAhead(t.sec(s)) : t.rateBehind(t.sec(s));
}
const powerWord = (t: T, a: number) => (a >= 250 ? t.powerGood : a >= 200 ? t.powerOk : t.powerLow);
const accWord = (t: T, r: number) => { const x = Math.abs(r); return x <= 5 ? t.accGreat : x <= 15 ? t.accGood : x <= 30 ? t.accOk : t.accLow; };
const evenWord = (t: T, b: number) => (b <= 0.5 ? t.evenGood : b <= 1.0 ? t.evenOk : t.evenLow);

/** Ukazatel „zpožďují se · přesně · předbíhají se" se značkou (a slabší značkou „před"). */
function rateGauge(t: T, r: number, before: number | null): string {
  const pos = (v: number) => Math.max(3, Math.min(97, 50 + (v / 30) * 47));
  return `<div class="gauge"><div class="mid"></div>${
    before !== null ? `<div class="mark before" style="left:${pos(before)}%"></div>` : ''
  }<div class="mark" style="left:${pos(r)}%"></div></div><div class="gauge-scale"><span>${t.slow}</span><span>${t.exact}</span><span>${t.fast}</span></div>`;
}

const photoOf = (o: ProtocolOrder, typ: string) => (o.fotky || []).find(f => f.typ === typ)?.url_cesta;
const heroPhoto = (o: ProtocolOrder) =>
  photoOf(o, 'titulni') || photoOf(o, 'cifernik') || [...(o.fotky || [])].filter(f => f.typ !== 'strojek').sort((a, b) => a.orderIndex - b.orderIndex)[0]?.url_cesta;
const safeUrl = (u: string | undefined) => (u && /^\/(?:uploads\/[\w./-]+|api\/track\/[a-f0-9]{16,64}\/photo\/\d+)$/.test(u) ? u : '');

// ── Moduly (pořadí = pořadí v záznamu) ───────────────────────────────────────

function moduleHero(c: Ctx): string {
  const o = c.order, t = c.t;
  const client = o.zakaznik?.jmeno?.trim();
  const realClient = client && !/^(neznámý|unknown)|intern/i.test(client) ? client : '';
  // Česky oslovujeme v 5. pádě (AI: Ado), anglicky křestním jménem.
  const hello = !realClient ? '' : c.lang === 'cs' && o.osloveni !== undefined ? (o.osloveni || '') : realClient.split(/\s+/)[0];
  const photo = safeUrl(heroPhoto(o));
  const days = o.prijato_kdy && o.dokonceno_kdy ? Math.max(1, Math.round((new Date(o.dokonceno_kdy).getTime() - new Date(o.prijato_kdy).getTime()) / 86400_000)) : null;
  const meta = [c.caliber && `${t.movement} ${escapeHtml(cap(c.caliber))}`, days && t.daysIn(days)].filter(Boolean);
  return `<div class="hero">
    <div class="hero-text">
      <div class="kicker">${ICONS.spark}${t.kicker}</div>
      <h1>${escapeHtml(c.watchTitle)}</h1>
      <p class="hello">${hello ? escapeHtml(t.hello(hello)) : t.helloAnon}</p>
      ${meta.length ? `<p class="meta">${meta.join('<i>·</i>')}</p>` : ''}
    </div>
    <div class="hero-pic">${photo ? `<img src="${photo}" alt="">` : DIAL_SVG}</div>
  </div>`;
}

/** Cesta dílnou — jen skutečné kroky: natáčení, nové díly, měření po servisu; plus poznámka hodináře. */
function moduleJourney(c: Ctx): string {
  const o = c.order, t = c.t;
  const names = (o.zaznamy || []).map(z => (z.nazev || '').toLowerCase());
  const has = (re: RegExp) => names.some(n => re.test(n));
  const parts = (o.dily || []).map(d => `${d.dil?.nazev || t.component}${d.mnozstvi > 1 ? ` (${d.mnozstvi}×)` : ''}`);
  const middle = list([
    has(/demont|rozeb/) && t.steps.demontaz,
    has(/čišt|cist|myt/) && t.steps.cisteni,
    has(/olej|maz/) && t.steps.olejovani,
    parts.length > 0 && t.steps.parts(escapeHtml(parts.join(', '))),
    has(/(?<!de)mont[áa]ž|(?<!de)montaz|slož|sloz/) && t.steps.montaz,
    has(/regul|seřiz|seriz/) && t.steps.regulace,
    c.tgOut.length > 0 && t.steps.measured,
  ]);
  const start = formatDate(o.prijato_kdy, c.lang), end = formatDate(o.dokonceno_kdy, c.lang);
  const steps = [
    `<li class="edge"><span class="node"></span><span>${t.jIn(start)}</span></li>`,
    ...middle.map(s => `<li><span class="node">${ICONS.check}</span><span>${s}</span></li>`),
    end ? `<li class="edge done"><span class="node"></span><span>${t.jOut(end)}</span></li>` : '',
  ].join('');
  const note = (o.diagnostika || '').trim();
  const noteHtml = note ? `<blockquote class="handnote"><span>${t.note}</span>${escapeHtml(cap(note)).replace(/\n+/g, '<br>')}</blockquote>` : '';
  if (!middle.length && !noteHtml) return '';
  return card('route', t.journey, `<ol class="journey">${steps}</ol>${noteHtml}`);
}

/** Jak teď jdou — věta, ukazatel, tři slova; čísla po polohách jen pro zvídavé. */
function moduleTimegrapher(c: Ctx): string {
  const t = c.t, L = c.lang;
  const main = c.tgOut.length ? c.tgOut : c.tgIn;
  if (!main.length) return '';
  const compare = c.tgOut.length > 0 && c.tgIn.length > 0;
  const r = avg(main.map(x => x.d)), a = avg(main.map(x => x.a)), b = avg(main.map(x => x.b));
  const rBefore = compare ? avg(c.tgIn.map(x => x.d)) : null;

  // Kondice jen z naměřených hodnot (všechny tři musí být známé).
  let verdict = '';
  if (c.tgOut.length && r !== null && a !== null && b !== null) {
    if (Math.abs(r) <= 6 && a >= 250 && b <= 0.6) verdict = t.verdictGreat;
    else if (Math.abs(r) <= 15 && a >= 200 && b <= 1.0) verdict = t.verdictGood;
  }

  const headline = r !== null ? `<p class="big">${rateSentence(t, r)}.</p>${rateGauge(t, r, rBefore)}` : '';
  let beforeLine = '';
  if (compare && rBefore !== null && r !== null) {
    const s = Math.round(Math.abs(rBefore));
    beforeLine = `<p class="ba">${t.before(s === 0 ? t.beforeSpot : rBefore > 0 ? t.beforeAhead(t.sec(s)) : t.beforeBehind(t.sec(s)))}</p>`;
  }
  const row = (icon: string, label: string, word: string) => `<div class="feel"><span class="ic">${ICONS[icon]}</span><span>${label}</span><b>${word}</b></div>`;
  const feels = [
    r !== null ? row('wind', t.accuracy, accWord(t, r)) : '',
    a !== null ? row('heart', t.power, powerWord(t, a)) : '',
    b !== null ? row('pulse', t.even, evenWord(t, b)) : '',
  ].filter(Boolean).join('');

  const cols = (['d', 'a', 'b'] as const).filter(k => main.some(x => x[k] !== null));
  const head: Record<string, string> = { d: t.rate, a: t.amp, b: t.be };
  const cell = (x: TimegrapherReading, k: 'd' | 'a' | 'b') => k === 'd' ? fmtN(L, x.d, 1, true) : k === 'a' ? (x.a === null ? '' : `${Math.round(x.a)}°`) : (x.b === null ? '' : `${fmtN(L, x.b, 1)} ms`);
  const table = main.length > 1
    ? `<details class="no-print"><summary>${t.curious(main.length)}</summary><table><thead><tr><th>${t.position}</th>${cols.map(k => `<th>${head[k]}</th>`).join('')}</tr></thead><tbody>${
        sortPositions(main).map(x => `<tr><td class="pos">${t.pos[x.pos] ?? escapeHtml(x.pos)}</td>${cols.map(k => `<td>${cell(x, k)}</td>`).join('')}</tr>`).join('')
      }</tbody></table></details>`
    : '';

  return card('pulse', c.tgOut.length ? t.tg : t.tgIntake,
    `${headline}${beforeLine}${feels ? `<div class="feels">${feels}</div>` : ''}${table}`,
    verdict ? `<span class="badge">${ICONS.check}${verdict}</span>` : '', 'tg');
}

/** Pohled dovnitř — jen když existuje skutečná fotka strojku. */
function moduleInside(c: Ctx): string {
  // Detail: fotka strojku, jinak ciferníku — pokud ji už nepoužívá hlavička.
  const hero = heroPhoto(c.order);
  const p = safeUrl([photoOf(c.order, 'strojek'), photoOf(c.order, 'cifernik')].find(u => u && u !== hero));
  if (!p) return '';
  return card('eye', c.t.inside, `<figure class="inside"><img src="${p}" alt=""><figcaption>${c.t.insideNote}</figcaption></figure>`, '', 'inside-card');
}

/** Zajímavost o tikání — jen u kalibru se známou frekvencí (čistý přepočet). */
function moduleFun(c: Ctx): string {
  const bph = detectBeatRate(c.order.znacka, c.order.kalibr, c.order.model);
  if (!bph || isAutomatic(c.order)) return ''; // text mluví o natahování prsty
  const t = c.t;
  const perSec = bph / 3600, perDay = bph * 24, perYearM = Math.floor((perDay * 365) / 1_000_000);
  return `<aside class="fun"><span class="ic">${ICONS.spark}</span><div><b class="fun-title">${t.funTitle}</b><p>${t.fun(perSec, fmtInt(c.lang, perDay), t.million(perYearM))}</p></div></aside>`;
}

/** Jak k nám přišly — postřehy a příslušenství jako štítky. */
function moduleArrived(c: Ctx): string {
  const o = c.order, t = c.t;
  const noticed = list([
    o.audit_vlasecnice && t.findings.vlas,
    o.audit_vrypy && t.findings.vrypy,
    o.audit_cifernik && t.findings.cifernik,
    o.audit_sklo && t.findings.sklo,
    o.audit_lumi && t.findings.lumi,
    o.audit_jine,
  ]);
  const accessories = list([
    o.prisl_tah && t.acc.tah, o.prisl_kuze && t.acc.kuze, o.prisl_pryz && t.acc.pryz,
    o.prisl_spona && t.acc.spona, o.prisl_box && t.acc.box, o.prisl_papiry && t.acc.papiry, o.prisl_jine,
  ]);
  const chips = (label: string, items: string[]) =>
    items.length ? `<div class="chips-row"><span class="lbl">${label}</span><div class="chips">${items.map(i => `<span class="chip">${escapeHtml(i)}</span>`).join('')}</div></div>` : '';
  return card('box', t.arrived, [
    chips(t.noticed, noticed),
    chips(t.cameWith, accessories.length ? accessories : o.prisl_nic ? [t.watchOnly] : []),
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
  return card('receipt', t.offer, table, escapeHtml(t.offerApproved(o.verze, formatDate(o.rozhodnuto_kdy, L))));
}

/** Péče (ikonky) + záruka jako razítko. */
function moduleCare(c: Ctx): string {
  const t = c.t, o = c.order;
  let until = '';
  if (o.dokonceno_kdy) { const d = new Date(o.dokonceno_kdy); d.setFullYear(d.getFullYear() + 1); until = formatDate(d, c.lang); }
  // Automaty se natahují pohybem ruky — rada o ranním natahování pro ně neplatí.
  const tips = t.careItems.filter(([ic]) => ic !== 'wind' || !isAutomatic(c.order)).map(([ic, txt]) => `<li><span class="ic">${ICONS[ic]}</span><span>${txt}</span></li>`).join('');
  const stamp = `<div class="stamp"><span class="st-top">${t.warrantyTitle}</span><b>${t.warrantyMonths}</b>${until ? `<span class="st-bot">${t.warrantyUntil(until)}</span>` : ''}</div>`;
  return card('heart', t.care, `<div class="care-wrap"><ul class="care">${tips}</ul>${stamp}</div><p class="fine">${t.warrantyNote}</p>`);
}

function moduleSignature(c: Ctx): string {
  const t = c.t;
  return `<div class="sign"><p>${t.thanks}</p><div class="who"><span class="script">Jiří Podolský</span><span>${t.role}</span></div></div>`;
}

const MODULES: ((c: Ctx) => string)[] = [
  moduleHero,
  moduleJourney,
  moduleTimegrapher,
  moduleFun,
  moduleInside,
  moduleArrived,
  moduleOffer,
  moduleCare,
  moduleSignature,
];

export function buildProtocolHtml(order: ProtocolOrder, lang: ProtocolLang = 'en', opts: { autoPrint?: boolean } = {}): string {
  const t = TEXTS[lang];
  const brand = (order.znacka || '').trim();
  const model = (order.model || '').trim();
  const watchTitle = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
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
  const autoPrint = opts.autoPrint
    ? `<script>window.addEventListener('load',function(){(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},250)})})</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Aurivon — ${t.htmlTitle} · ${escapeHtml(watchTitle)}</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;1,9..144,400&family=Inter:wght@400;500;600&family=Caveat:wght@500;600&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 10mm 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  :root { --ink: #2a251e; --muted: #857b6c; --line: #ece3d3; --paper: #fffdf8; --bg: #efe6d6; --gold: #a8803f; --gold-soft: #f6ecda; --sage: #4f8a66; --sage-soft: #e7f1e9; --rose: #c97b63; }
  html, body { margin: 0; padding: 0; width: 100%; overflow-x: hidden; touch-action: pan-y; -webkit-text-size-adjust: 100%; }
  body { font-family: Inter, "Segoe UI", Helvetica, Arial, sans-serif; color: var(--ink); font-size: 13.5px; line-height: 1.6;
         background: radial-gradient(circle at 15% 0%, #f7f0e3 0, transparent 45%), radial-gradient(circle at 100% 100%, #e8dcc6 0, transparent 50%), var(--bg); min-height: 100vh; }
  h1, h2, .big, .sign p, .fun-title { font-family: Fraunces, Georgia, "Times New Roman", serif; }
  .page { max-width: 780px; margin: 32px auto; background: var(--paper); border-radius: 28px; padding: 34px 42px 26px; position: relative; overflow: hidden;
          box-shadow: 0 1px 0 rgba(0,0,0,.03), 0 30px 70px -35px rgba(70,45,10,.45); }
  .page::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 6px; background: linear-gradient(90deg, #d8b878, var(--gold), #d8b878); }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .brand { font-family: Fraunces, Georgia, serif; font-size: 19px; letter-spacing: .32em; }
  .brand small { display: block; font-family: Inter, sans-serif; font-size: 9.5px; letter-spacing: .16em; color: var(--muted); text-transform: uppercase; margin-top: 2px; }
  .top-r { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; justify-content: flex-end; }
  .lang { display: inline-flex; padding: 3px; border-radius: 99px; background: var(--gold-soft); }
  .lang a { font-size: 11px; font-weight: 600; letter-spacing: .08em; color: var(--gold); text-decoration: none; padding: 5px 11px; border-radius: 99px; }
  .lang a.on { background: #fff; color: var(--ink); box-shadow: 0 1px 3px rgba(70,45,10,.18); }
  .ref { font-size: 10.5px; color: var(--muted); text-align: right; letter-spacing: .04em; }
  .hero { display: grid; grid-template-columns: 1fr 210px; gap: 28px; align-items: center; padding: 26px 0 6px; }
  .kicker { display: inline-flex; align-items: center; gap: 6px; background: var(--gold-soft); color: var(--gold); font-size: 11.5px; font-weight: 600; padding: 5px 12px 5px 9px; border-radius: 99px; }
  .kicker svg { width: 14px; height: 14px; }
  h1 { font-size: 44px; line-height: 1.02; font-weight: 600; margin: 14px 0 10px; letter-spacing: -.01em; }
  .hello { font-size: 15px; margin: 0 0 12px; max-width: 470px; color: #4d453a; }
  .meta { font-size: 12px; color: var(--muted); margin: 0; } .meta i { font-style: normal; margin: 0 8px; color: #cdbd9f; }
  .hero-pic { width: 210px; height: 210px; border-radius: 50%; overflow: hidden; background: var(--gold-soft); box-shadow: 0 0 0 6px #fff, 0 0 0 7px var(--line), 0 18px 40px -18px rgba(70,45,10,.5); }
  .hero-pic img { width: 100%; height: 100%; object-fit: cover; display: block; } .hero-pic .dial { width: 100%; height: 100%; display: block; }
  .card { margin-top: 18px; border: 1px solid var(--line); border-radius: 22px; padding: 20px 22px; background: #fff; }
  .card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 10px; margin-bottom: 12px; }
  h2 { font-size: 20px; font-weight: 600; margin: 0; display: flex; align-items: center; gap: 10px; }
  h2 .ic, .feel .ic, .care .ic, .fun > .ic { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; background: var(--gold-soft); color: var(--gold); flex-shrink: 0; }
  .note { font-size: 11px; color: var(--muted); text-align: right; }
  .badge { display: inline-flex; align-items: center; gap: 5px; background: var(--sage-soft); color: var(--sage); font-size: 12px; font-weight: 600; padding: 5px 12px 5px 8px; border-radius: 99px; }
  .badge svg { width: 15px; height: 15px; }
  .journey { list-style: none; margin: 0; padding: 0 0 0 4px; }
  .journey li { position: relative; display: flex; gap: 14px; align-items: center; padding: 7px 0; font-size: 14px; }
  .journey li:not(:last-child)::after { content: ""; position: absolute; left: 13px; top: 30px; bottom: -8px; width: 2px; background: repeating-linear-gradient(180deg, var(--line) 0 4px, transparent 4px 8px); }
  .journey .node { width: 28px; height: 28px; flex-shrink: 0; border-radius: 50%; background: var(--sage-soft); color: var(--sage); display: flex; align-items: center; justify-content: center; position: relative; z-index: 1; }
  .journey .node svg { width: 15px; height: 15px; }
  .journey .edge { color: var(--muted); font-size: 12.5px; } .journey .edge .node { background: #fff; border: 2px solid var(--line); }
  .journey .edge.done { color: var(--ink); font-weight: 600; } .journey .edge.done .node { background: var(--gold); border-color: var(--gold); box-shadow: 0 0 0 4px var(--gold-soft); }
  .handnote { margin: 14px 0 0; padding: 12px 16px; background: #fffaf0; border-left: 3px solid #e2cfa6; border-radius: 0 14px 14px 0; font-family: Caveat, "Segoe Script", cursive; font-size: 21px; line-height: 1.25; color: #3d3428; }
  .handnote span { display: block; font-family: Inter, sans-serif; font-size: 10.5px; color: var(--muted); text-transform: uppercase; letter-spacing: .12em; margin-bottom: 4px; }
  .tg { background: linear-gradient(180deg, #fff 0%, #fffaf2 100%); }
  .big { font-size: 25px; line-height: 1.25; margin: 0 0 16px; } .big b { color: var(--gold); font-weight: 600; }
  .gauge { position: relative; height: 12px; border-radius: 99px; background: linear-gradient(90deg, #f0d6cb, #f5ecdd 32%, #dcebdf 44%, #dcebdf 56%, #f5ecdd 68%, #f0d6cb); }
  .gauge .mid { position: absolute; left: 50%; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--sage); opacity: .45; border-radius: 2px; }
  .gauge .mark { position: absolute; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; background: var(--ink); border: 4px solid #fff; box-shadow: 0 2px 6px rgba(0,0,0,.3); }
  .gauge .mark.before { background: #fff; border: 2px dashed var(--muted); box-shadow: none; width: 16px; height: 16px; margin: -8px 0 0 -8px; }
  .gauge-scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin-top: 6px; }
  .ba { font-size: 12.5px; color: var(--muted); margin: 10px 0 0; }
  .feels { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 18px; }
  .feel { display: flex; flex-direction: column; gap: 6px; border-radius: 16px; background: var(--paper); border: 1px solid var(--line); padding: 12px 14px; }
  .feel > span:nth-child(2) { font-size: 11px; color: var(--muted); } .feel b { font-size: 15px; font-weight: 600; color: var(--ink); }
  .feel .ic { width: 28px; height: 28px; } .feel .ic svg { width: 16px; height: 16px; }
  details { margin-top: 14px; } summary { cursor: pointer; font-size: 12px; color: var(--muted); }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; font-variant-numeric: tabular-nums; }
  th { font-weight: 500; font-size: 10.5px; color: var(--muted); text-align: center; padding: 4px; border-bottom: 1px solid var(--line); }
  td { text-align: center; padding: 6px 4px; border-bottom: 1px solid #f4efe6; } td small { font-size: 10.5px; color: var(--muted); }
  td.pos, th:first-child { text-align: left; }
  table.offer .amt { text-align: right; white-space: nowrap; }
  table.offer tr.total td { border-bottom: 0; border-top: 1px solid var(--ink); font-weight: 600; padding-top: 8px; }
  .fun { margin-top: 18px; display: flex; gap: 14px; align-items: flex-start; padding: 16px 20px; border-radius: 22px; background: linear-gradient(120deg, #2f2a22, #4a3f2e); color: #f5ecdc; }
  .fun > .ic { background: rgba(255,255,255,.1); color: #e7c98d; }
  .fun-title { display: block; font-size: 17px; font-weight: 600; color: #fff; margin-bottom: 2px; } .fun p { margin: 0; font-size: 13.5px; color: #e9dfcc; } .fun p b { color: #f3d79e; font-weight: 600; }
  .inside { margin: 0; } .inside img { width: 100%; max-height: 380px; object-fit: cover; object-position: center; border-radius: 16px; display: block; }
  .inside figcaption { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .chips-row { display: flex; gap: 12px; padding: 6px 0; align-items: baseline; } .chips-row + .chips-row { border-top: 1px dashed var(--line); }
  .lbl { width: 130px; flex-shrink: 0; font-size: 12px; color: var(--muted); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; } .chip { background: var(--paper); border: 1px solid var(--line); border-radius: 99px; padding: 3px 11px; font-size: 12.5px; }
  .care-wrap { display: grid; grid-template-columns: 1fr 132px; gap: 18px; align-items: center; }
  .care { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; } .care li { display: flex; gap: 12px; align-items: center; }
  .care .ic { width: 30px; height: 30px; } .care .ic svg { width: 16px; height: 16px; }
  .stamp { width: 132px; height: 132px; border-radius: 50%; border: 2px solid var(--gold); outline: 1px dashed var(--gold); outline-offset: -9px; color: var(--gold);
           display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; transform: rotate(-8deg); background: #fffaf0; }
  .stamp .st-top { font-size: 10px; letter-spacing: .2em; text-transform: uppercase; } .stamp b { font-family: Fraunces, Georgia, serif; font-size: 22px; line-height: 1.1; margin: 2px 0; }
  .stamp .st-bot { font-size: 10.5px; }
  .fine { font-size: 11px; color: var(--muted); margin: 14px 0 0; }
  .sign { margin-top: 28px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
  .sign p { margin: 0; font-size: 17px; max-width: 420px; line-height: 1.4; }
  .who { text-align: right; } .who span { display: block; font-size: 11px; color: var(--muted); }
  .who .script { font-family: Caveat, "Segoe Script", cursive; font-size: 32px; color: var(--ink); line-height: 1; }
  footer { margin-top: 22px; padding-top: 12px; border-top: 1px dashed var(--line); font-size: 10.5px; color: var(--muted); display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  @media screen and (max-width: 640px) {
    .page { margin: 0; border-radius: 0; padding: 26px 18px 20px; }
    .hero { grid-template-columns: 1fr; gap: 18px; } .hero-pic { width: 160px; height: 160px; order: -1; }
    h1 { font-size: 34px; } .big { font-size: 21px; }
    .feels { grid-template-columns: 1fr; } .chips-row { flex-direction: column; gap: 4px; } .lbl { width: auto; }
    .care-wrap { grid-template-columns: 1fr; } .stamp { margin: 0 auto; }
  }
  @media print {
    body { background: #fff; } .page { margin: 0 auto; box-shadow: none; border-radius: 0; padding: 0 14mm; max-width: none; } .page::before { display: none; }
    .no-print { display: none !important; } .card, .sign, .hero, .fun { break-inside: avoid; }
    .fun { background: #f6ecda; color: var(--ink); } .fun p { color: var(--ink); } .fun-title { color: var(--ink); } .fun p b { color: var(--gold); }
  }
</style>
</head>
<body>
<div class="page">
  <div class="top">
    <div class="brand">AURIVON<small>${t.atelier}</small></div>
    <div class="top-r">
      <nav class="lang no-print" aria-label="Language"><a href="?lang=cs"${lang === 'cs' ? ' class="on" aria-current="true"' : ''}>CZ</a><a href="?lang=en"${lang === 'en' ? ' class="on" aria-current="true"' : ''}>EN</a></nav>
      <div class="ref">${t.record} ${ctx.refCode}</div>
    </div>
  </div>

  ${body}

  <footer><span>${t.footer}</span><span>${serial ? `${t.serial} ${escapeHtml(serial)} · ` : ''}${ctx.refCode}</span></footer>
</div>
${autoPrint}
</body>
</html>`;
}
