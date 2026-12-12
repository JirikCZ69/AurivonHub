/**
 * Watch Radar — rozpoznání modelu z názvu (a popisu) inzerátu. Čisté funkce, testy v tests/radar.test.ts.
 *
 * Slovník není vymyšlený: přezdívky Primů a kalibry Seiko jsou vytěžené z ~1 400 skutečných titulků
 * z Aukra (2026-12-01) a z vlastních prodaných zakázek (Sport 2, Televize, Šupina, Hulk, 7009…).
 *
 * Výsledek je klíč pro srovnání (značka | řada | kalibr) + jistota. Ceny se pak hledají od nejpřesnější
 * shody (stejná řada i kalibr) po nejhrubší (jen značka) — viz valuation.ts.
 */
import { fold, movementFromText } from '@/lib/radar/normalize';

export type Druh = 'HODINKY' | 'DAMSKE' | 'DETSKE' | 'KAPESNI' | 'KONVOLUT' | 'DIL' | 'NEKOMPLETNI';
export type Model = {
  znacka: string | null;     // kanonická značka (malými písmeny), null = nepoznáno
  rada: string | null;       // řada / přezdívka (prim: sport, televize…; seiko: 5, sportsmatic…)
  kalibr: string | null;     // prim: 66, 68…; seiko: 7009, 6309, 7s26…
  druh: Druh;
  quartz: boolean;           // rozpoznaný quartz (Seiko SQ, kalibr 7N…) → radar ho zahodí
  jistota: number;           // 0–1: jak jistě víme, o jaký model jde
};

// Azbuka → latinka (sovětské hodinky: „Заря", „Победа", „Кировские"), jinak by ji norm() celou zahodil.
const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'j', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'ch', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'ju', я: 'ja',
};
const translit = (s: string) => s.toLowerCase().replace(/[а-яё]/g, ch => CYR[ch] ?? ch);
// Tečka zůstává jen mezi číslicemi (kalibr „66.3"); na konci slova („Stříbrné Omega.") by rozbila shodu značky.
const norm = (s: string) => ` ${fold(translit(s)).replace(/[^a-z0-9.]+/g, ' ').replace(/\.(?!\d)|(?<!\d)\./g, ' ').replace(/\s+/g, ' ').trim()} `;

// ── Značky ─────────────────────────────────────────────────────────────

/** Kanonická značka ← varianty zápisu (bez diakritiky, malými). Pořadí nehraje roli, delší varianty se zkouší první. */
const BRANDS: Record<string, string[]> = {
  prim: ['prim', 'primka', 'primky', 'primek'],
  seiko: ['seiko'],
  poljot: ['poljot', 'polyot', 'polet', 'poliot'],
  raketa: ['raketa'],
  vostok: ['vostok', 'wostok', 'komandirskie'],
  slava: ['slava'],
  pobeda: ['pobeda', 'pobieda', 'pabeda'],
  zvezda: ['zvezda'],
  start: ['start 17', 'start sssr', 'start cccp'],
  junost: ['junost'],
  luch: ['luch', 'luc', 'luc'],
  chaika: ['chaika', 'cajka', 'tschaika', 'chajka'],
  molnija: ['molnija'],
  sturmanskie: ['sturmanskie', 'shturmanskie'],
  mir: ['mir 17'],
  sekonda: ['sekonda'],
  ruhla: ['ruhla', 'umf'],
  glashutte: ['glashutte', 'gub', 'glashuette', 'spezimatic', 'spezichron'],
  junghans: ['junghans', 'junghams'],
  kienzle: ['kienzle'],
  dugena: ['dugena'],
  anker: ['anker'],
  doxa: ['doxa'],
  certina: ['certina'],
  tissot: ['tissot'],
  omega: ['omega'],
  longines: ['longines'],
  zenith: ['zenith'],
  eterna: ['eterna', 'eterna matic', 'eternamatic'],
  enicar: ['enicar'],
  roamer: ['roamer'],
  oris: ['oris'],
  rado: ['rado'],
  cyma: ['cyma'],
  zentra: ['zentra'],
  arsa: ['arsa'],
  felca: ['felca'],
  atlantic: ['atlantic'],
  orient: ['orient'],
  citizen: ['citizen'],
  timex: ['timex'],
  condor: ['condor'],
  record: ['record geneve', 'record'],
  heuer: ['heuer', 'tag heuer'],
  rolex: ['rolex'],
  // Doplněno 2026-12-12 z titulků bez poznané značky (41 % nabídek); krátká / víceznačná slova jen ve spojení.
  zaria: ['zaria', 'zarja', 'zarya'],
  lanco: ['lanco'],
  festina: ['festina'],
  breitling: ['breitling'],
  iwc: ['iwc', 'iwc schaffhausen'],
  'girard perregaux': ['girard perregaux', 'girard'],
  'jaeger lecoultre': ['jaeger lecoultre', 'jaeger le coultre', 'lecoultre', 'le coultre'],
  'universal geneve': ['universal geneve', 'universal geneva'],
  'vacheron constantin': ['vacheron constantin', 'vacheron'],
  kirovskie: ['kirovskie', 'kirovskije'],
  majak: ['majak', 'mayak'],
  kama: ['kama'],
  zim: ['zim cccp', 'zim sssr', 'hodinky zim'],
  strela: ['strela'],
  glycine: ['glycine'],
  fero: ['fero feldmann', 'fero'],
  osco: ['osco'],
  bucherer: ['bucherer'],
  ogival: ['ogival'],
  hmt: ['hmt'],
  moeris: ['moeris', 'meoris'],
  cornavin: ['cornavin'],
  adriatica: ['adriatica'],
  'west end': ['west end', 'west end watch'],
  helvetia: ['helvetia'],
  'revue thommen': ['revue thommen', 'thommen'],
  mido: ['mido'],
  movado: ['movado'],
  bulova: ['bulova'],
  hamilton: ['hamilton'],
  wittnauer: ['wittnauer'],
  elgin: ['elgin'],
  waltham: ['waltham'],
  // „líp" (= lépe) se po odstranění diakritiky píše stejně → LIP jen ve spojení.
  lip: ['lip france', 'lip nautic', 'lip dauphine', 'lip himalaya', 'montre lip', 'hodinky lip'],
  dogma: ['dogma'],
  olma: ['olma'],
  langendorf: ['langendorf'],
  lemania: ['lemania'],
  cortebert: ['cortebert'],
  exacto: ['exacto'],
  gruen: ['gruen'],
  marvin: ['marvin'],
  rodania: ['rodania'],
  fortis: ['fortis'],
  delbana: ['delbana'],
  ingersoll: ['ingersoll'],
  rotary: ['rotary'],
  invicta: ['invicta'],
  laco: ['laco'],
  technos: ['technos'],
  aureole: ['aureole'],
  cartier: ['cartier'],
  'maurice lacroix': ['maurice lacroix'],
  zodiac: ['zodiac'],
};
const BRAND_LIST = Object.entries(BRANDS).flatMap(([k, vs]) => vs.map(v => [k, ` ${v} `] as const)).sort((a, b) => b[1].length - a[1].length);
// „à la Rolex", „styl Omega" — značka jen jako přirovnání (u Primů časté: „Prim ala Rolex").
const LIKE_PREFIX = / (ala|a la|styl|style|jako|typ|replika|replica|homage) $/;

export function brandOf(text: string, sourceBrand?: string | null): string | null {
  const t = norm(text);
  if (sourceBrand) {
    const sb = norm(sourceBrand);
    const hit = BRAND_LIST.find(([, v]) => sb.includes(v));
    if (hit) return hit[0];
  }
  let best: { k: string; at: number } | null = null;
  for (const [k, v] of BRAND_LIST) {
    let i = t.indexOf(v);
    while (i >= 0) {
      if (!LIKE_PREFIX.test(t.slice(Math.max(0, i - 12), i + 1))) { if (!best || i < best.at) best = { k, at: i }; break; }
      i = t.indexOf(v, i + 1);
    }
  }
  return best?.k ?? null;
}

// ── Prim ───────────────────────────────────────────────────────────────

/** Přezdívky / řady Primu (vytěžené z titulků; vlevo kanonická, vpravo varianty zápisu). */
const PRIM_RADY: [string, string[]][] = [
  ['pospartak', ['pospartak', 'po spartak', 'po spartaku', 'post spartak']],
  ['spartak', ['spartak']],
  ['sport', ['sport ii', 'sport 2', 'sport i', 'sport']],
  ['televize', ['velka televize', 'mala televize', 'televize', 'televizor', 'tv']],
  ['traktor', ['traktor']],
  ['elegant', ['elegant']],
  ['brusel', ['bruselsky styl', 'brusel', 'bruselak']],
  ['soudek', ['soudek', 'soudkove', 'soudkovy']],
  ['pavoucek', ['pavoucek', 'pavouk']],
  ['sipky', ['sipky', 'sipka']],
  ['tabule', ['tabule']],
  ['hvezdicky', ['hvezdicky', 'hvezdicka']],
  ['diplomat', ['diplomat']],
  ['hulk', ['hulk']],
  ['pyzamo', ['pyzamo']],
  ['sorela', ['sorela']],
  ['vlocka', ['vlocka']],
  ['saturn', ['saturn']],
  ['supina', ['supina', 'supinka']],
  ['orlik', ['orlik']],
  ['kosmos', ['kosmos']],
  ['olympic', ['olympic']],
  ['rally', ['rally']],
  ['igor', ['igor']],
  ['elton', ['elton']],
  ['ancre', ['ancre']],
  ['automatic', ['automatic', 'automat']],
].map(([k, vs]) => [k as string, (vs as string[]).map(v => ` ${v} `)]);
// Kalibry Primu (DUN / Elton). Dvojčíslí samo o sobě je nejisté (rok, průměr) — bere se jen u slova kalibr/Prim nebo s desetinnou variantou.
const PRIM_CAL = /(?:kal(?:ibr)?\.?|cal\.?|dun|prim|strojek) ?(50|53|60|66|68|69|70|71|96|98)(?:\.\d)?\b/;
const PRIM_CAL_DOTTED = /\b(50|53|66|68|69|70|96)\.\d\b/;

function primModel(t: string): { rada: string | null; kalibr: string | null } {
  let rada: string | null = null;
  for (const [k, vs] of PRIM_RADY) if (vs.some(v => t.includes(v))) { rada = k; break; }
  const c = t.match(PRIM_CAL) ?? t.match(PRIM_CAL_DOTTED);
  return { rada, kalibr: c?.[1] ?? null };
}

// ── Seiko ──────────────────────────────────────────────────────────────

const SEIKO_RADY: [string, string[]][] = [
  ['grand seiko', ['grand seiko']],
  ['king seiko', ['king seiko', 'kingseiko']],
  ['lord matic', ['lord matic', 'lordmatic', 'lord marvel']],
  ['sportsmatic', ['sportsmatic', 'sports matic']],
  ['bell-matic', ['bell matic', 'bellmatic']],
  ['actus', ['actus']],
  ['presmatic', ['presmatic']],
  ['presage', ['presage']],
  ['prospex', ['prospex']],
  ['skx', ['skx']],
  ['turtle', ['turtle']],
  ['samurai', ['samurai']],
  ['monster', ['monster']],
  ['alpinist', ['alpinist']],
  ['cocktail time', ['cocktail time', 'cocktail']],
  ['advan', ['advan']],
  ['5', ['seiko 5', 'seiko five', '5 sports', '5 automatic', '5 actus']],
].map(([k, vs]) => [k as string, (vs as string[]).map(v => ` ${v} `)]);
// Quartz řady / technologie Seiko (v datech: „Seiko SQ", „Quarzuhr", „Lassale", 7T32, 7A28…).
const SEIKO_QUARTZ_RADY = / (sq|sq100|lassale|chorus|kinetic|solar|spring drive|astron|arctura|velatura|coutura|pulsar|lorus) /;
// Reference „7009-876A" / samostatný kalibr „7S26", „6309", „4R36". Ceny („7000 kc") se vynechají.
// Pomlčka je po normalizaci mezera → kód pouzdra za kalibrem („7N43 8B20") se spolkne, aby se nevzal jako kalibr.
const SEIKO_CAL = /\b([2-8]\d{3}|[1-9][a-z]\d{2})(?: [0-9a-z]{4}\b| \d{3}[a-z]?\b)?(?! ?(?:kc|czk|eur|usd|mm|g\b))/g;
const SEIKO_QUARTZ_CAL = /^(7n|7t|7a|7c|7k|7m|5y|5m|5j|5d|5t|6a|8f|8m|4n|1n|2c|2e|2y|3y|4f|6m|74|75|7122|7123|8122|8123|8222|8223|8229|4004)/;
// Kalibry začínající písmenem (A158, H601, M159, V33F, Y121…) jsou u Seiko quartz; bere se jen tvar s kódem pouzdra.
const SEIKO_LETTER_QUARTZ = / [ahmvy]\d{2}[0-9a-z] [0-9a-z]{4} /;

function seikoModel(t: string): { rada: string | null; kalibr: string | null; quartz: boolean } {
  let rada: string | null = null;
  for (const [k, vs] of SEIKO_RADY) if (vs.some(v => t.includes(v))) { rada = k; break; }
  let kalibr: string | null = null;
  let quartz = SEIKO_QUARTZ_RADY.test(t) || SEIKO_LETTER_QUARTZ.test(t);
  for (const m of t.matchAll(SEIKO_CAL)) {
    const c = m[1];
    if (/^(19|20)\d\d$/.test(c)) continue;          // letopočet
    if (SEIKO_QUARTZ_CAL.test(c)) { quartz = true; continue; }
    kalibr = c; break;
  }
  // Výslovný quartz znak v tomtéž textu (SQ, Pulsar, kalibr H601-…) vyhrává nad číslem, které jen vypadá jako
  // mechanický kalibr (kód pouzdra „5009"). Popis jiného kusu se sem nepromítne — název a popis se čtou zvlášť.
  if (quartz) kalibr = null;
  return { rada, kalibr, quartz };
}

// ── Druh (pánské / dámské / konvolut / díl) ────────────────────────────

// Německé množné číslo („Uhren", „Damenuhren") = víc kusů; „Uhrenarmband" je jedno slovo → díl, ne konvolut.
const LOT = / (konvolut|konvult|lot of|lot|sada|sbirka hodinek|bundle|konvolut hodinek|\d+ ?ks|\d+ ?kusu|\d+ ?x hodinky|\d+ hodinek|[2-9]\d? (?:\w+ ){0,3}watches|\w*uhren) /;
const LADIES = / (damske|damsky|damska|damen\w*|ladies|lady|womens|women|woman|womans|zenske|zensky) /;
const KIDS = / (detske|detsky|chlapecke|chlapecky|divci|kinder|kinderuhr|boys|childrens) /;
// Kapesní hodinky mají jiný trh a ceny — do srovnání s náramkovými nepatří (nález z prodaných kusů 2026-12-01).
const POCKET = / (kapesni|kapesak\w*|klickov\w*|cibule|pocket|taschenuhr\w*|savonette|lepine) /;
const PART = / (strojek|strojky|stroj|stroje|hodinovy stroj|hodinove stroje|cifernik|ciferniky|ciselnik|ciselniky|pouzdro|pouzdra|reminek|naramek|sklicko|korunka|rucicky|movement|uhrwerk|zifferblatt|gehause|dial|case|strap|bezel|rotor|armband|uhrenarmband|band|bander|armbander|bracelet) /;
// Nástěnné / stolní hodiny a budíky (i jejich číselníky, třeba „Prim TV ø 300") nejsou náramkové hodinky (nález 2026-12-02).
const CLOCK = / (nastenne|nastenny|nastenna|stolni|budik|budiky|budicek|kyvadlove|wanduhr|tischuhr|wecker|clock) /;
const WATCH = / (hodinky|hodinek|hodinkach|hodinkam|hodinkami|naramkove|naramkac\w*|watch|watches|uhr|armbanduhr|herrenuhr|montre|orologio) /;

// Příslušenství, nářadí a literatura (nález 2026-12-12: stovky řemenů, sklíček, tahů a nářadí se počítaly jako hodinky).
// Kniha / katalog = nikdy hodinky („Primky – Hovorka, 2. rozšířené vydání" by jinak byla značka Prim).
// „Servisní knížka" / „box and book" u hodinek a „limitované vydání" knihou nejsou → jen jednoznačné tvary.
const BOOK = / (kniha|knihy|katalog|katalogy|katalogu|publikace|prirucka|(?:rozsirene|druhe|prvni|nove|\d+\.?) vydani|\d+ stran|catalog|catalogue) /;
// Nářadí: hodinky „s pinzetou" se neprodávají → stačí, že slovo není až za slovem „hodinky".
const TOOL = / (stahovak\w*|kovadlin\w*|kopyto|pinzet\w*|sroubovak\w*|navlek\w*|paky|paka|lupa|nastroj\w*|naradi|otvirak\w*|tool|tools|werkzeug) /;
// Řemen, tah, sklíčka, stěžejky, krabička… Rozhoduje pořadí: „Hodinky Prim s koženým řemínkem" / „PRIM + krabička"
// jsou hodinky, „Krabička na hodinky Prim" / „sklíčka na hodinky Prim" / „18mm řemen" ne.
const ACC_WORDS = 'remen|remeny|remenu|reminek|reminky|reminku|pasek|pasky|tah|tahy|naramek|naramku|naramky|sklicka|sklicek|osick\\w*|stezej\\w*|spona|krabick\\w*|etue|box|sacek';
// Díly prodávané zvlášť („ručky Prim", „luneta PS2 Prim Sport", „Číselník na hodinky PRIM", „DEKLÍK - PRIM PS2") — nález 2026-12-12
// u kusů bez uvedeného stavu. Tahle slova ale popisují i celé hodinky („spadlá ručka", „malá vteřinovka", „prasklé sklíčko"),
// proto rozhodují jen na začátku názvu (do 3. slova) nebo ve spojení „… na / pro hodinky".
const PART_WORDS = 'strojek|strojky|stroj|cifernik\\w*|ciselnik\\w*|pouzdro|pouzdra|korunka|korunky|rucicky|rucky|rucka|vterinovk\\w*|luneta|lunety|tesneni|deklik\\w*|vicko|vicka|rotor|sklicko';
const ACCESSORY = new RegExp(` (${ACC_WORDS})(?= )`, 'g');
const PART_LEAD = new RegExp(`^ (?:[a-z0-9]+ ){0,2}(${PART_WORDS}) `);
// „pouzdro NA art deco hodinky", „řemínek PRO Prim" = díl pro hodinky, ať je značka kdekoli („na opravu" / „na díly" ne).
const ACC_FOR = new RegExp(` (${ACC_WORDS}|${PART_WORDS})( [a-z0-9]+){0,2} (na|pro|k|ke|do|for|fur|zu) (?!opravu|dily|diely|nd|nahradni|renovaci|servis|hodinkach)`);
// „s krabičkou", „+ 7 řemínků", „vč. krabičky" = hodinky s příslušenstvím → takové slovo se nepočítá.
const WITH_BEFORE = / (s|se|a|plus|vc|vcetne|with|mit|und|and)( [a-z0-9.]+){0,2} $/;
const firstAt = (t: string, re: RegExp) => { const m = re.exec(t); return m ? m.index : Infinity; };
function accessoryAt(t: string) {
  for (const m of t.matchAll(ACCESSORY)) if (!WITH_BEFORE.test(t.slice(0, m.index + 1))) return m.index;
  return Infinity;
}
function brandAt(t: string) {
  let at = Infinity;
  for (const [, v] of BRAND_LIST) { const i = t.indexOf(v); if (i >= 0 && i < at) at = i; }
  return at;
}
/** Titulek je o příslušenství / nářadí / knize, ne o hodinkách. */
function isAccessory(t: string): boolean {
  if (BOOK.test(t)) return true;
  const watchAt = firstAt(t, WATCH);
  if (firstAt(t, TOOL) < watchAt) return true;
  const acc = Math.min(accessoryAt(t), PART_LEAD.test(t) ? 0 : Infinity);
  if (acc < watchAt && acc < brandAt(t)) return true;
  // Díl „pro" hodinky — jen když ho nepředchází slovo „hodinky" („Hodinky Prim, řemínek na zápěstí 20 cm").
  const m = ACC_FOR.exec(t);
  return !!m && m.index < watchAt && !WITH_BEFORE.test(t.slice(0, m.index + 1));
}

// Chybí podstatný díl (korunka, ručky, sklo, víko, strojek, ciferník). Chybějící řemínek nevadí — ten je levný.
const MISSING_PART = '(korunk\\w*|krone|crown|ruc\\w*|zeiger|hands|sklick\\w*|skla|sklo|glas|crystal|glass|vick\\w*|vik\\w*|zadni\\w* vick\\w*|boden|gehauseboden|caseback|case back|back|strojk\\w*|strojek|werk|uhrwerk|movement|cifernik\\w*|zifferblatt|dial)';
const INCOMPLETE = new RegExp(
  ` (nekompletni|neuplne|neuplny|unvollstandig|incomplete|torzo|(?:bez|chybi|ohne|no|without|missing) ${MISSING_PART}|${MISSING_PART} (?:chybi|fehlt|fehlen|missing)) `,
);

/** Text (už normalizovaný) zmiňuje chybějící podstatný díl. „28 mm (měřeno bez korunky)" je rozměr, ne chybějící díl. */
// Řemínek / pásek nevadí: „rozbitý pásek nekompletní" ani „nekompletní řemínek" nejsou nekompletní hodinky.
const STRAP = '(?:pasek\\w*|pasku|reminek|reminku|remink\\w*|naramek|naramku|strap\\w*|band\\w*|armband\\w*|bracelet)';
const STRAP_NOTE = new RegExp(` (?:${STRAP}(?: \\w+){0,2} (?:nekompletni|neuplne|neuplny|chybi|fehlt|missing)|(?:nekompletni|neuplny|neuplne) ${STRAP}) `, 'g');
const saysMissing = (t: string) => INCOMPLETE.test(
  t.replace(/ (mm|mereno|merene|merena|prumer\w*|sirk\w*)( \w+){0,2} bez korunky /g, ' ').replace(STRAP_NOTE, ' '),
);

/** Výčet klíčových slov („na díly, bez korunky, patina, …") — prodejci jím lákají hledání, pravdivost nejde poznat. */
const TAG_LIST_COMMAS = 8;

/**
 * Chybějící díl podle POPISU (prodejci ho častěji napíšou do popisu než do názvu).
 * Bere se věta po větě; `jiste` = běžná věta („Nefunkční, chybí zadní víčko"), ne výčet klíčových slov.
 * Ověřeno na 185 kandidátech (2026-12-02): 2 jisté nálezy (chybí víčko, torzo), 1 výčet slov.
 * Fotky to zatím nenahradí: lokální vision model (Qwen3-VL-8B) chybějící korunku na skutečných inzerátech nepoznal.
 */
export function missingFromDescription(popis?: string | null): { veta: string; jiste: boolean } | null {
  if (!popis) return null;
  let weak: { veta: string; jiste: boolean } | null = null;
  for (const raw of popis.slice(0, 6000).split(/[.!?\n;]+/)) {
    const s = raw.replace(/\s+/g, ' ').trim();
    if (s.length < 4 || !saysMissing(norm(s))) continue;
    if ((s.match(/,/g) ?? []).length < TAG_LIST_COMMAS) return { veta: s.length > 160 ? `${s.slice(0, 157)}…` : s, jiste: true };
    // Z výčtu ukázat jen ty položky, které díl zmiňují.
    weak ??= { veta: s.split(',').map(x => x.trim()).filter(x => saysMissing(norm(x))).join(', ').slice(0, 160), jiste: false };
  }
  return weak;
}

export function druhOf(title: string): Druh {
  const t = norm(title);
  if (isAccessory(norm(title.replace(/\+/g, ' plus ')))) return 'DIL';
  if (LOT.test(t)) return 'KONVOLUT';
  if (PART.test(t) && !WATCH.test(t)) return 'DIL';
  // „Budík" je i náramkový (Poljot Alarm, „náramkové hodinky s budíkem") — ten zůstane hodinkami.
  if (CLOCK.test(t) && !WATCH.test(t)) return 'DIL';
  if (saysMissing(t)) return 'NEKOMPLETNI';
  if (POCKET.test(t)) return 'KAPESNI';
  if (LADIES.test(t)) return 'DAMSKE';
  if (KIDS.test(t)) return 'DETSKE';
  return 'HODINKY';
}

// ── Celek ──────────────────────────────────────────────────────────────

/**
 * Model z názvu (+ volitelně popisu, + značky z parametrů zdroje).
 * Název má přednost; popis jen doplní, co v názvu chybí (prodejci v popisu zmiňují i jiné modely).
 */
export function recognize(title: string, description?: string | null, sourceBrand?: string | null): Model {
  const tt = norm(title);
  const td = description ? norm(description.slice(0, 1500)) : '';
  const znacka = brandOf(title, sourceBrand) ?? (td ? brandOf(description!.slice(0, 600)) : null);
  const druh = druhOf(title);
  let rada: string | null = null, kalibr: string | null = null, quartz = false;
  if (znacka === 'prim') {
    const a = primModel(tt); const b = td ? primModel(td) : { rada: null, kalibr: null };
    rada = a.rada ?? b.rada; kalibr = a.kalibr ?? b.kalibr;
  } else if (znacka === 'seiko') {
    const a = seikoModel(tt); const b = td ? seikoModel(td) : { rada: null, kalibr: null, quartz: false };
    rada = a.rada ?? b.rada; kalibr = a.kalibr ?? b.kalibr; quartz = a.quartz || (!a.kalibr && !b.kalibr && b.quartz);
  }
  // „Quarzuhr", „Quartz", „Battery"… v názvu platí u všech značek.
  if (movementFromText(title) === 'QUARTZ') quartz = true;
  // Jistota: značka 0,4; řada +0,3 (v názvu) / +0,2 (z popisu); kalibr +0,3 / +0,2. Díl / konvolut ji sníží.
  let jistota = 0;
  if (znacka) {
    jistota = 0.4;
    if (rada) jistota += (znacka === 'prim' ? primModel(tt).rada : seikoModel(tt).rada) ? 0.3 : 0.2;
    if (kalibr) jistota += (znacka === 'prim' ? primModel(tt).kalibr : seikoModel(tt).kalibr) ? 0.3 : 0.2;
  }
  if (druh === 'KONVOLUT' || druh === 'DIL') jistota *= 0.5;
  return { znacka, rada, kalibr, druh, quartz, jistota: Math.round(jistota * 100) / 100 };
}

/** Klíč modelu pro srovnání: „prim|sport|66", „seiko|5|7009", „poljot|-|-". */
export const modelKey = (m: Pick<Model, 'znacka' | 'rada' | 'kalibr'>) => `${m.znacka ?? '-'}|${m.rada ?? '-'}|${m.kalibr ?? '-'}`;

const BRAND_LABEL: Record<string, string> = { glashutte: 'Glashütte', iwc: 'IWC', lip: 'LIP', 'jaeger lecoultre': 'Jaeger-LeCoultre', 'girard perregaux': 'Girard-Perregaux', 'universal geneve': 'Universal Genève' };

/** Čitelný název modelu pro UI („Prim Sport (kal. 66)", „Seiko 5 · 7009"). */
export function modelLabel(m: Pick<Model, 'znacka' | 'rada' | 'kalibr'>): string {
  if (!m.znacka) return 'Neznámá značka';
  const brand = BRAND_LABEL[m.znacka] ?? m.znacka.replace(/(^| )\w/g, c => c.toUpperCase());
  if (m.znacka === 'seiko') {
    const r = m.rada && !['king seiko', 'grand seiko'].includes(m.rada) ? ` ${m.rada.replace(/\b\w/g, c => c.toUpperCase())}` : m.rada ? '' : '';
    const head = m.rada === 'king seiko' ? 'King Seiko' : m.rada === 'grand seiko' ? 'Grand Seiko' : `Seiko${r}`;
    return m.kalibr ? `${head} · ${m.kalibr.toUpperCase()}` : head;
  }
  const rada = m.rada ? ` ${m.rada.charAt(0).toUpperCase()}${m.rada.slice(1)}` : '';
  return `${brand}${rada}${m.kalibr ? ` (kal. ${m.kalibr})` : ''}`;
}
