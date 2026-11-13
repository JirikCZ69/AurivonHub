/**
 * Aurivon Hub - Horology AI Engine
 * Primární engine: Google Gemini API. Sekundární fallback: lokální Ollama.
 *
 * Zásady:
 * - API klíč výhradně z prostředí (GEMINI_API_KEY v .env.local), posílá se v hlavičce, ne v URL
 *   (URL se dostává do logů proxy a chybových hlášek).
 * - Model dostává POUZE fakta ze zakázky a má zakázáno je doplňovat. Žádné výchozí hodnoty
 *   typu „+3 s/d" nebo „kompletní servis" — co nebylo zapsáno, v textu nebude.
 * - Když AI není dostupná, funkce to přiznají (LLMUnavailableError), místo aby vrátily
 *   vymyšlený výsledek, který by vypadal jako odpověď AI.
 */

const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
const OLLAMA_BASE_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const OLLAMA_DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'fast-model:latest';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export class LLMUnavailableError extends Error {
  constructor(message = 'AI engine není dostupný (Gemini ani lokální model neodpověděl).') {
    super(message);
    this.name = 'LLMUnavailableError';
  }
}

export interface GenerateOptions {
  model?: string;
  systemPrompt?: string;
  timeoutMs?: number;
  temperature?: number;
  jsonFormat?: boolean;
  maxOutputTokens?: number;
  /** Video/obrázky v nízkém rozlišení (~66 tokenů na snímek místo 258) — u videa stačí a šetří limity. */
  mediaResolution?: 'MEDIA_RESOLUTION_LOW' | 'MEDIA_RESOLUTION_MEDIUM' | 'MEDIA_RESOLUTION_HIGH';
  /** Práce na pozadí (analýza videa): při přetížení Gemini víc pokusů s delšími pauzami (až ~4 min). */
  patient?: boolean;
}

export type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } }
  | { file_data: { mime_type: string; file_uri: string } };

/** Vyčistí výstup modelu od tagů <think>…</think> a obalových markdown bloků. */
export function cleanModelOutput(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '');
  }
  return cleaned.trim();
}

/** Přechodné výpadky Gemini (přetížení 503, limit 429, timeout, síť) — má smysl to zkusit znovu. */
class GeminiTransientError extends Error {}

/**
 * Vyčerpaný denní limit (free tier: např. 20 požadavků/den na Flash). Opakovat nemá smysl —
 * každý další pokus se jen počítá do limitu. hoursLeft = za kolik hodin se limit obnoví.
 */
export class GeminiQuotaError extends Error {
  constructor(public model: string, public hoursLeft: number | null, public freeTier: boolean) {
    super(`Denní limit Gemini (${model}${freeTier ? ', free tier' : ''}) je vyčerpaný${hoursLeft !== null ? ` — obnoví se asi za ${hoursLeft} h` : ''}.`);
    this.name = 'GeminiQuotaError';
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Gemini s opakováním: při přetížení Google („high demand" 503), limitu nebo timeoutu to zkusí
 * až 3× s pauzou, dokud nevyprší celkový čas (2× timeout jednoho pokusu, min. 40 s).
 * Trvalé chyby (špatný klíč, neznámý model, zablokovaný obsah) se neopakují.
 */
async function callGemini(parts: GeminiPart[], options: GenerateOptions): Promise<string> {
  const perAttempt = options.timeoutMs || 25000;
  const pauses = options.patient ? [5000, 15_000, 30_000, 60_000, 90_000] : [1500, 4000];
  const deadline = Date.now() + (options.patient ? perAttempt * 3 + pauses.reduce((a, b) => a + b, 0) : Math.max(40_000, 2 * perAttempt));
  for (let attempt = 1; ; attempt++) {
    const remaining = deadline - Date.now();
    try {
      return await callGeminiOnce(parts, options, Math.min(perAttempt, remaining));
    } catch (err) {
      const transient = err instanceof GeminiTransientError;
      const pause = pauses[Math.min(attempt - 1, pauses.length - 1)];
      if (!transient || attempt > pauses.length || deadline - Date.now() - pause < 5000) throw err;
      console.warn(`[Gemini] pokus ${attempt} selhal (${err.message}), zkouším znovu…`);
      await sleep(pause);
    }
  }
}

async function callGeminiOnce(parts: GeminiPart[], options: GenerateOptions, timeoutMs: number): Promise<string> {
  if (!GEMINI_API_KEY) throw new LLMUnavailableError('GEMINI_API_KEY není nastaven v .env.local');
  const model = options.model || GEMINI_MODEL;

  const payload: Record<string, unknown> = {
    contents: [{ parts }],
    generationConfig: {
      temperature: options.temperature ?? 0.7,
      maxOutputTokens: options.maxOutputTokens ?? 2048,
      ...(options.jsonFormat ? { response_mime_type: 'application/json' } : {}),
      ...(options.mediaResolution ? { mediaResolution: options.mediaResolution } : {}),
    },
    ...(options.systemPrompt ? { system_instruction: { parts: [{ text: options.systemPrompt }] } } : {}),
  };

  let res: Response;
  try {
    res = await fetch(`${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // Timeout nebo výpadek sítě.
    throw new GeminiTransientError(err instanceof Error ? err.message : String(err));
  }

  if (!res.ok) {
    const full = await res.text().catch(() => '');
    if (res.status === 429) {
      // Denní kvóta (…PerDay…) se neopakuje; minutový limit ano (přejde za pár vteřin).
      try {
        const details: { violations?: { quotaId?: string }[]; retryDelay?: string }[] = JSON.parse(full)?.error?.details ?? [];
        const ids = details.flatMap(d => d.violations ?? []).map(v => v.quotaId ?? '');
        const delay = Number.parseFloat(details.find(d => d.retryDelay)?.retryDelay ?? '');
        if (ids.some(id => /PerDay/i.test(id)) || delay > 300) {
          throw new GeminiQuotaError(model, Number.isFinite(delay) ? Math.ceil(delay / 3600) : null, ids.some(id => /FreeTier/i.test(id)));
        }
      } catch (e) {
        if (e instanceof GeminiQuotaError) throw e;
      }
    }
    const errText = full.slice(0, 300);
    const msg = `Gemini HTTP ${res.status}: ${errText}`;
    throw [429, 500, 502, 503, 504].includes(res.status) ? new GeminiTransientError(msg) : new Error(msg);
  }
  const data = await res.json();
  const text: string = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
  if (!text.trim()) throw new Error(`Gemini vrátil prázdnou odpověď (${data?.candidates?.[0]?.finishReason || 'bez důvodu'})`);
  return cleanModelOutput(text);
}

export async function queryGemini(prompt: string, options: GenerateOptions = {}): Promise<string> {
  try {
    return await callGemini([{ text: prompt }], options);
  } catch (err) {
    console.error(`[Gemini] ${options.model || GEMINI_MODEL}:`, err instanceof Error ? err.message : err);
    throw err;
  }
}

/** Gemini s obrázky/videem (bez Ollama fallbacku — lokální model video nezvládne). */
export async function queryGeminiParts(parts: GeminiPart[], options: GenerateOptions = {}): Promise<string> {
  try {
    return await callGemini(parts, options);
  } catch (err) {
    console.error(`[Gemini] ${options.model || GEMINI_MODEL}:`, err instanceof Error ? err.message : err);
    throw err;
  }
}

export const geminiConfigured = () => Boolean(GEMINI_API_KEY);

/** Lokální Ollama (/api/generate) jako záložní engine. */
export async function queryOllama(prompt: string, options: GenerateOptions = {}): Promise<string> {
  const model = options.model || OLLAMA_DEFAULT_MODEL;
  const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      system: options.systemPrompt,
      stream: false,
      ...(options.jsonFormat ? { format: 'json' } : {}),
      options: { temperature: options.temperature ?? 0.7 },
    }),
    signal: AbortSignal.timeout(options.timeoutMs || 60000),
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  const text = cleanModelOutput(data.response || '');
  if (!text) throw new Error('Ollama vrátila prázdnou odpověď');
  return text;
}

/** Gemini → Ollama. Když selžou oba, vyhodí LLMUnavailableError. */
export async function queryLLM(prompt: string, options: GenerateOptions = {}): Promise<{ text: string; source: 'gemini' | 'ollama' }> {
  if (GEMINI_API_KEY) {
    try {
      return { text: await queryGemini(prompt, options), source: 'gemini' };
    } catch (geminiErr) {
      console.warn('[LLM] Gemini selhalo, zkouším lokální Ollamu…', geminiErr instanceof Error ? geminiErr.message : '');
    }
  }
  try {
    // Ollama nesmí dostat Gemini název modelu.
    // Lokální model se při prvním použití načítá do paměti — potřebuje víc času než Gemini.
    return { text: await queryOllama(prompt, { ...options, model: undefined, timeoutMs: Math.max(60_000, options.timeoutMs || 0) }), source: 'ollama' };
  } catch (ollamaErr) {
    console.warn('[LLM] Ollama nedostupná:', ollamaErr instanceof Error ? ollamaErr.message : ollamaErr);
    throw new LLMUnavailableError();
  }
}

export const AURIVON_SYSTEM_RULES = `Jsi oficiální AI asistent a copywriter prestižního pražského hodinářského ateliéru Aurivon (restaurování, servis a kurátorství vintage i luxusních mechanických hodinek).

PRAVIDLA TÓNU A STYLU (styl.md):
1. Hlas: První osoba jednotného čísla ("provedl jsem", "ke mně dorazily"), osobní hodinářský příběh, věcně a s hrdostí, bez přehánění. Čtenáře oslovuj "vy" (vykání).
2. Instagram:
   - Úvodní řádek: Značka + model + lákavý obrat.
   - 1 až 2 věty: V jakém stavu hodinky dorazily nebo jaký mají příběh.
   - Odrážky (•) "Provedený servis:" - výčet prací PŘESNĚ podle zadaných faktů.
   - Závěr: Otázka nebo výzva (zpráva / komentáře).
   - Poslední řádek: 3 až 5 hashtagů (#znacka #model #Aurivon #hodinar / #watchmaker).
   - Emoji střídmě, maximálně 3 v celém textu.
3. eBay a Chrono24: poctivý, technický, sběratelský tón v mezinárodní angličtině, bez emoji.
4. Přísný zákaz klišé: "skvělá příležitost", "neváhejte", "jedinečný skvost", "nevyužitý kousek minulosti".
5. Pokud hodinář zadá vlastní instrukce, zapracuj je prioritně.
6. FAKTA: Používej výhradně fakta uvedená v zadání. Nikdy si nevymýšlej provedené práce, vyměněné díly,
   naměřené hodnoty (odchylka, amplituda, beat error), rok výroby, původ ani příslušenství.
   Když údaj chybí, prostě ho nezmiňuj. Raději kratší text než nepravdivý.`;

/** Fakta o zakázce pro prompt. Jen vyplněné údaje — nic se nedoplňuje. */
export interface WatchFacts {
  brand: string;
  model?: string | null;
  caliber?: string | null;
  caseMaterial?: string | null;
  serial?: string | null;
  condition?: string | null;
  works?: string[];
  timegrapher?: { pos: string; d: number | null; a: number | null; b: number | null }[];
  accessories?: string[];
  price?: number | null;
  customInstructions?: string;
}

export function formatWatchFacts(f: WatchFacts): string {
  const lines = [`- Značka: ${f.brand}`];
  if (f.model) lines.push(`- Model: ${f.model}`);
  if (f.caliber) lines.push(`- Kalibr: ${f.caliber}`);
  if (f.caseMaterial) lines.push(`- Materiál pouzdra: ${f.caseMaterial}`);
  if (f.condition) lines.push(`- Stav: ${f.condition}`);
  if (f.works?.length) lines.push(`- Provedené práce (zapsal hodinář): ${f.works.join('; ')}`);
  if (f.timegrapher?.length) {
    const tg = f.timegrapher.map(r => {
      const parts = [
        r.d !== null ? `${r.d > 0 ? '+' : ''}${r.d} s/d` : null,
        r.a !== null ? `amplituda ${r.a}°` : null,
        r.b !== null ? `beat error ${r.b} ms` : null,
      ].filter(Boolean);
      return `${r.pos}: ${parts.join(', ')}`;
    });
    lines.push(`- Naměřeno na vibrografu po seřízení: ${tg.join(' | ')}`);
  }
  if (f.accessories?.length) lines.push(`- Příslušenství: ${f.accessories.join(', ')}`);
  if (f.price) lines.push(`- Cena: ${Math.round(f.price)} Kč`);
  return lines.join('\n');
}

function customInstructionBlock(instr?: string) {
  return instr?.trim()
    ? `\n\nPOKYN HODINÁŘE (prioritní, ale fakta nepřepisuje):\n"${instr.trim()}"`
    : '';
}

/**
 * Inzeráty pro Instagram, eBay a Chrono24.
 * Při nedostupné AI vrací věcnou šablonu složenou jen z fakt (source: 'template').
 */
export async function generateWatchListings(facts: WatchFacts): Promise<{
  ebay: string;
  chrono24: string;
  instagram: string;
  source: 'gemini' | 'ollama' | 'template';
}> {
  const prompt = `Fakta o hodinkách (nic jiného nepoužívej):
${formatWatchFacts(facts)}${customInstructionBlock(facts.customInstructions)}

Úkol: Vygeneruj 3 stručné inzeráty (každý do 80 slov) oddělené přesně těmito značkami:

===INSTAGRAM===
(Český IG příspěvek v 1. osobě hodináře s odrážkami servisu a hashtagy)

===EBAY===
(Anglický sběratelský listing)

===CHRONO24===
(Anglický popis kondice a servisu pro mezinárodní sběratele)`;

  try {
    const { text, source } = await queryLLM(prompt, { systemPrompt: AURIVON_SYSTEM_RULES, temperature: 0.6, timeoutMs: 20000 });
    const pick = (re: RegExp) => text.match(re)?.[1]?.trim() || '';
    const instagram = pick(/===INSTAGRAM===([\s\S]*?)(?:===EBAY===|===CHRONO24===|$)/i);
    const ebay = pick(/===EBAY===([\s\S]*?)(?:===CHRONO24===|===INSTAGRAM===|$)/i);
    const chrono24 = pick(/===CHRONO24===([\s\S]*?)(?:===INSTAGRAM===|===EBAY===|$)/i);
    if (instagram && ebay && chrono24) return { instagram, ebay, chrono24, source };
    console.warn('[LLM] Odpověď nemá všechny tři sekce, používám šablonu pro chybějící.');
    const tpl = listingTemplates(facts);
    return { instagram: instagram || tpl.instagram, ebay: ebay || tpl.ebay, chrono24: chrono24 || tpl.chrono24, source };
  } catch (err) {
    if (!(err instanceof LLMUnavailableError)) throw err;
    return { ...listingTemplates(facts), source: 'template' };
  }
}

/** Věcná šablona bez AI — výhradně ze zadaných fakt. */
function listingTemplates(f: WatchFacts) {
  const title = `${f.brand} ${f.model || ''}`.trim();
  const tgDu = f.timegrapher?.find(r => r.pos === 'DU') ?? f.timegrapher?.[0];
  const tgEn = tgDu
    ? [tgDu.d !== null && `${tgDu.d > 0 ? '+' : ''}${tgDu.d} s/d`, tgDu.a !== null && `${tgDu.a}° amplitude`, tgDu.b !== null && `${tgDu.b} ms beat error`].filter(Boolean).join(', ') + ` (${tgDu.pos})`
    : '';
  const tag = `#${f.brand.replace(/[^\p{L}\p{N}]/gu, '')}`;
  const works = f.works?.length ? f.works : [];

  const instagram = [
    title,
    works.length ? `\nProvedený servis:\n${works.map(w => `• ${w}`).join('\n')}` : '',
    tgDu ? `\nNaměřeno po seřízení: ${tgEn}` : '',
    f.customInstructions ? `\n${f.customInstructions}` : '',
    `\n${tag} #Aurivon #hodinar #watchmaker`,
  ].filter(Boolean).join('\n');

  const specs = [
    f.caliber && `Caliber: ${f.caliber}`,
    f.caseMaterial && `Case: ${f.caseMaterial}`,
    f.condition && `Condition: ${f.condition}`,
    tgEn && `Timegrapher: ${tgEn}`,
    works.length && `Service: ${works.join('; ')}`,
    f.accessories?.length && `Includes: ${f.accessories.join(', ')}`,
  ].filter(Boolean).join('\n');

  return {
    instagram,
    ebay: `${title}\n\n${specs}\n\nServiced by Aurivon Atelier, Prague.`.trim(),
    chrono24: `${title}\n\n${specs}\n\nAurivon Atelier, Prague.`.trim(),
  };
}

/**
 * Přeformuluje popisek podle příkazu hodináře. Při nedostupné AI vyhodí LLMUnavailableError —
 * původní text se tak nikdy nepřepíše náhražkou.
 */
export async function refineCaptionWithAI(currentCaption: string, userInstruction: string, facts?: WatchFacts): Promise<string> {
  const prompt = `Přeformuluj tento text pro Instagram podle instrukce hodináře.

STÁVAJÍCÍ TEXT:
"""
${currentCaption}
"""
${facts ? `\nFAKTA O ZAKÁZCE (jediný povolený zdroj nových informací):\n${formatWatchFacts(facts)}\n` : ''}
INSTRUKCE HODINÁŘE:
"${userInstruction}"

Pravidla:
- Hlas hodináře (1. osoba). Zachovej přesná fakta, nic nepřidávej nad rámec textu a fakt výše.
- Na konec 3-5 hashtagů včetně #Aurivon.
- Vrať POUZE finální text bez úvodních komentářů.`;

  const { text } = await queryLLM(prompt, { systemPrompt: AURIVON_SYSTEM_RULES, temperature: 0.6, timeoutMs: 20000 });
  if (text.length < 10) throw new LLMUnavailableError('AI vrátila nepoužitelně krátký text.');
  return text;
}

export interface VisionResult {
  znacka: string;
  model: string;
  kalibr: string;
  eshop_cifernik_cs: string;
  eshop_cifernik_en: string;
  eshop_kondice_cs: string;
  eshop_kondice_en: string;
  eshop_popis_cs: string;
  eshop_popis_en: string;
}

/**
 * Multimodální analýza fotky přes Gemini Vision.
 * Bez fotky nebo při výpadku vyhodí chybu — dřív vracela natvrdo „King Seiko 5626",
 * což se pak propsalo do e-shopu jako fakt.
 */
export async function analyzeWatchWithVision(
  imageBase64: string,
  metadata?: { size?: string; serial?: string; price?: string }
): Promise<VisionResult> {
  const match = imageBase64.match(/^data:(image\/(?:jpeg|png|webp|heic|heif));base64,(.+)$/);
  const mime = match?.[1] || 'image/jpeg';
  const data = match?.[2] || imageBase64;

  const prompt = `Analyzuj hodinky na fotografii pro hodinářský ateliér Aurivon.
${metadata?.size ? `Průměr pouzdra: ${metadata.size} mm.` : ''}
${metadata?.serial ? `Sériové číslo: ${metadata.serial}.` : ''}
${metadata?.price ? `Předpokládaná cena: ${metadata.price} Kč.` : ''}

Identifikuj značku, model a kalibr jen podle toho, co je na fotce skutečně vidět. Co nelze rozpoznat, vrať jako prázdný řetězec.
Popiš ciferník a viditelný stav česky i anglicky. Nevymýšlej servisní historii.
Vrať POUZE validní JSON v tomto tvaru:
{"znacka":"","model":"","kalibr":"","eshop_cifernik_cs":"","eshop_cifernik_en":"","eshop_kondice_cs":"","eshop_kondice_en":"","eshop_popis_cs":"","eshop_popis_en":""}`;

  const text = await callGemini(
    [{ inline_data: { mime_type: mime, data } }, { text: prompt }],
    { temperature: 0.2, jsonFormat: true, timeoutMs: 30000 }
  );
  const parsed = JSON.parse(text) as Partial<VisionResult>;
  const keys: (keyof VisionResult)[] = ['znacka', 'model', 'kalibr', 'eshop_cifernik_cs', 'eshop_cifernik_en', 'eshop_kondice_cs', 'eshop_kondice_en', 'eshop_popis_cs', 'eshop_popis_en'];
  return Object.fromEntries(keys.map(k => [k, typeof parsed[k] === 'string' ? parsed[k]!.trim() : ''])) as unknown as VisionResult;
}
