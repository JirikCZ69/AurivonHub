/**
 * Kapitoly servisu — krátké titulky do reelu („Vyjímání ručiček", „Rozebírání strojku").
 *
 * Do videu jde vždy jen název fáze z tohoto pevného seznamu, nikdy dlouhý popis od AI.
 * Zdroj fáze pro úsek videa:
 *  1. Gemini popis natáčení vrací u každého úseku „faze" přímo z tohoto seznamu (nové analýzy),
 *  2. u starších analýz se fáze odvodí z popisu „co" podle klíčových slov (phaseFromText),
 *  3. když nic nesedí → bez titulku (raději nic než nepřesný text).
 */

export const SERVICE_PHASES = [
  'Otevírání pouzdra',
  'Sundávání sklíčka',
  'Vyjímání ručiček',
  'Vyjímání strojku',
  'Sundávání ciferníku',
  'Rozebírání strojku',
  'Čištění',
  'Olejování',
  'Skládání strojku',
  'Rozkmit setrvačky',
  'Seřizování',
  'Nasazování ciferníku',
  'Nasazování ručiček',
  'Vkládání strojku',
  'Zavírání pouzdra',
  'Hotové hodinky',
] as const;

export type ServicePhase = (typeof SERVICE_PHASES)[number];

const norm = (s: string) => s.toLowerCase().normalize('NFC');

/** Název fáze z odpovědi AI → přesně položka seznamu (velikost písmen / diakritika tolerantně), jinak null. */
export function normalizePhase(v: unknown): ServicePhase | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const key = norm(v.trim()).replace(/[.!]+$/, '');
  return SERVICE_PHASES.find(p => norm(p) === key) ?? null;
}

const has = (t: string, ...re: RegExp[]) => re.some(r => r.test(t));
const REMOVE = /(vyjím|vyjm|stahuj|stáh|sundav|sundá|sejm|sloup|odstraň|odděl|páč|zved|odšroub|vyšroub|povol|uvoln|vytah|vytáh|odkládá)/;
const ATTACH = /(nasaz|nasad|nasouv|usaz|lisuj|zalis|přiklád|připev|vkládá|vlož|montuj|nasazuje)/;

/**
 * Fáze z českého popisu úseku (Gemini „co"), např. „vyjímá ručičky pomocí šroubováku přes sáček" → „Vyjímání ručiček".
 * Pořadí pravidel je důležité: konkrétní díl (ručičky, ciferník, sklíčko…) má přednost před obecným rozebíráním.
 */
export function phaseFromText(text: string | null | undefined): ServicePhase | null {
  const t = norm(text || '');
  if (!t.trim()) return null;

  if (has(t, /setrvač/) && has(t, /(kmit|rozběh|běží|spouští|osciluj|tiká)/)) return 'Rozkmit setrvačky';
  if (has(t, /(vibrograf|timegrapher|seřiz|regul)/)) return 'Seřizování';
  if (has(t, /(olej|maz[aá]|maže|mazivo|namaz)/)) return 'Olejování';
  if (has(t, /(čist|ultrazvuk|myje|omývá|oplach)/)) return 'Čištění';
  // „finální úprava" není hotové hodinky (Gemini tak popsal zavírání dýnkem) → jen výslovně hotové / na ruce.
  if (has(t, /(hotov|na zápěstí|na ruce)/)) return 'Hotové hodinky';

  if (has(t, /ručič/)) return has(t, ATTACH) && !has(t, REMOVE) ? 'Nasazování ručiček' : has(t, REMOVE) ? 'Vyjímání ručiček' : null;
  if (has(t, /ciferník/)) return has(t, ATTACH) && !has(t, REMOVE) ? 'Nasazování ciferníku' : has(t, REMOVE) ? 'Sundávání ciferníku' : null;
  if (has(t, /sklíč/)) return has(t, REMOVE) ? 'Sundávání sklíčka' : null;
  if (has(t, /(dýn[ek]|víčk|víček|víko)/)) {
    if (has(t, /(otevír|otvír|odšroub|sundav|sundá|páč|odklop)/)) return 'Otevírání pouzdra';
    if (has(t, /(zavír|zašroub|zaklap|nasazuje)/)) return 'Zavírání pouzdra';
    return null;
  }
  const movementInCase = has(t, /stroj(ek|ku)/) && has(t, /pouzdr/);
  if (has(t, /stroj(ek|ku) z pouzdra/) || (movementInCase && has(t, REMOVE))) return 'Vyjímání strojku';
  if (has(t, /stroj(ek|ku) do pouzdra/) || (movementInCase && has(t, ATTACH))) return 'Vkládání strojku';

  const parts = /(kol|soukol|můst|šroub|součást|díl|páčk|pružin|perovník|platin|mechanism)/;
  if (has(t, /(sklád|sestav|smontov|^montáž)/)) return 'Skládání strojku';
  if (has(t, /(rozebír|demont)/) || (has(t, parts) && has(t, REMOVE))) return 'Rozebírání strojku';
  if (has(t, parts) && has(t, /(zašroub|utahuj|dotahuj)/)) return 'Skládání strojku';
  return null;
}

const STAGE: Record<ServicePhase, 'rozebirani' | 'cisteni' | 'olejovani' | 'montaz' | 'hotovo'> = {
  'Otevírání pouzdra': 'rozebirani', 'Sundávání sklíčka': 'rozebirani', 'Vyjímání ručiček': 'rozebirani',
  'Vyjímání strojku': 'rozebirani', 'Sundávání ciferníku': 'rozebirani', 'Rozebírání strojku': 'rozebirani',
  'Čištění': 'cisteni', 'Olejování': 'olejovani',
  'Skládání strojku': 'montaz', 'Rozkmit setrvačky': 'montaz', 'Seřizování': 'montaz', 'Nasazování ciferníku': 'montaz',
  'Nasazování ručiček': 'montaz', 'Vkládání strojku': 'montaz', 'Zavírání pouzdra': 'montaz',
  'Hotové hodinky': 'hotovo',
};

/** Etapa servisu jako jedna obecná fáze (rozebírání / čištění / olejování / skládání) — pro popisek dřív,
 *  než střih ověří jednotlivé kroky. Etapa z popisu videa je spolehlivá, jednotlivé kroky ne (zakázka 20). */
const STAGE_AS_PHASE: Partial<Record<(typeof STAGE)[ServicePhase], ServicePhase>> = {
  rozebirani: 'Rozebírání strojku', cisteni: 'Čištění', olejovani: 'Olejování', montaz: 'Skládání strojku',
};

export function stagePhases(phases: (ServicePhase | null)[]): ServicePhase[] {
  const order = ['rozebirani', 'cisteni', 'olejovani', 'montaz'] as const;
  const seen = new Set(phases.filter((p): p is ServicePhase => !!p).map(p => STAGE[p]));
  return order.filter(s => seen.has(s)).map(s => STAGE_AS_PHASE[s]!);
}

/**
 * Fáze úseku v natáčení, které hodinář pojmenoval („Montáž", „Regulace"…). Název natáčení je spolehlivější
 * než směr práce podle AI (lite model plete skládání s rozebíráním): v montáži nikdy „Rozebírání…".
 */
export function phaseInSession(phase: ServicePhase | null, sessionPhase: ServicePhase | null): ServicePhase | null {
  if (!sessionPhase) return phase;
  if (!phase) return sessionPhase;
  return STAGE[sessionPhase] === 'montaz' && STAGE[phase] === 'rozebirani' ? sessionPhase : phase;
}

/** Výchozí délka příběhu reelu v sekundách (bez úvodního záběru a karty): 55 s → hotový reel ~60 s. */
export const DEFAULT_REEL_SECONDS = 55;

/** Seznam pro prompt Gemini (jedna fáze na úsek, nebo null). */
export const PHASE_PROMPT_LIST = SERVICE_PHASES.map(p => `„${p}"`).join(', ');
