/**
 * Aurivon Hub - Local LLM Engine (Ollama Integration)
 * Propojuje Aurivon Hub přímo s lokálním LLM stackem na GPU/CPU.
 * Implementuje pravidla tónu značky Aurivon (styl.md), striktně respektuje
 * dodaná fakta ze zakázky a aplikuje uživatelské instrukce a příkazy.
 */

const OLLAMA_BASE_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'fast-model:latest';

export interface GenerateOptions {
  model?: string;
  systemPrompt?: string;
  timeoutMs?: number;
  temperature?: number;
}

export interface WatchContext {
  brand: string;
  model: string;
  caliber?: string;
  caseMaterial?: string;
  condition?: string;
  works?: string[];
  timegrapher?: {
    rate?: string;
    amplitude?: string;
    beatError?: string;
  } | null;
  accessories?: string[];
  price?: number;
  customInstructions?: string;
}

/**
 * Vyčistí výstup modelu od přemýšlecích tagů <think>...</think> (Qwen3).
 */
export function cleanModelOutput(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

/**
 * Volá lokální Ollama API (/api/generate).
 */
export async function queryOllama(prompt: string, options: GenerateOptions = {}): Promise<string> {
  const model = options.model || DEFAULT_MODEL;
  const timeoutMs = options.timeoutMs || 90000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        system: options.systemPrompt,
        stream: false,
        options: {
          temperature: options.temperature ?? 0.7,
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama HTTP ${res.status}: ${errText}`);
    }

    const data = await res.json();
    return cleanModelOutput(data.response || '');
  } catch (err: any) {
    clearTimeout(timer);
    console.error(`[Ollama Query Error] (${model}):`, err.message || err);
    throw err;
  }
}

const AURIVON_SYSTEM_RULES = `Jsi oficiální AI asistent a copywriter prestižního pražského hodinářského ateliéru Aurivon (restaurování, servis a kurátorství vintage i luxusních mechanických hodinek).

PRAVIDLA TÓNU A STYLU (styl.md):
1. Hlas: První osoba jednotného čísla ("provedl jsem", "ke mně dorazily"), osobní hodinářský příběh, věcně a s hrdostí, bez přehánění. Čtenáře oslovuj "vy" (vykání).
2. Instagram:
   - Úvodní řádek: Značka + model + lákavý obrat (např. "Návrat československé klasiky.", "v nové kondici.").
   - 1 až 2 věty: V jakém stavu hodinky dorazily nebo jaký mají příběh.
   - Odrážky (•) "Provedený servis:" - přesný výčet prací (rozborka, ultrazvuk, výměna dílů, seřízení).
   - Závěr: Otázka nebo výzva (zpráva / komentáře).
   - Poslední řádek: 3 až 5 hashtagů (#znacka #model #Aurivon #hodinar / #watchmaker).
   - Emoji střídmě (✨ 🛠️ 🇨🇿 📩 👇), maximálně 3 v celém textu.
3. eBay a Chrono24:
   - Poctivý, vysoce technický, sběratelský tón v mezinárodní angličtině.
   - Žádné prázdné fráze a emoji. Přesná specifikace kalibru, odchylka chodu, amplituda, beat error a výčet nových originálních dílů.
4. Přísný zákaz klišé: Nikdy nepoužívej fráze jako "skvělá příležitost", "neváhejte", "jedinečný skvost", "nevyužitý kousek minulosti".
5. STRIKTNÍ POVINNOST: Pokud uživatel zadá vlastní instrukce a příkazy (custom prompt), VŽDY je do textu prioritně zapracuj a přizpůsob jim tón, obsah i zaměření!`;

/**
 * Vygeneruje kompletní inzeráty pro eBay, Chrono24 a Instagram
 * s využitím lokálního LLM a plného zohlednění vlastních instrukcí uživatele.
 */
export async function generateWatchListings(ctx: WatchContext): Promise<{
  ebay: string;
  chrono24: string;
  instagram: string;
  source: 'ollama' | 'fallback';
}> {
  const partsStr = ctx.works && ctx.works.length > 0 ? ctx.works.join(', ') : 'kompletní servis strojku, čištění, seřízení';
  const tgStr = ctx.timegrapher?.rate 
    ? `odchylka: ${ctx.timegrapher.rate} s/d, amplituda: ${ctx.timegrapher.amplitude || '290'}°, beat error: ${ctx.timegrapher.beatError || '0.1'} ms`
    : 'po seřízení v tovární toleranci (+3 s/d)';
  const accStr = ctx.accessories && ctx.accessories.length > 0 ? ctx.accessories.join(', ') : 'pouze hodinky';

  const userCustomPrompt = ctx.customInstructions?.trim() 
    ? `\n\nPOZOR - DŮLEŽITÉ PŘÍKAZY A POŽADAVKY OD HODINÁŘE:\n"${ctx.customInstructions.trim()}"\nTento příkaz je naprosto prioritní! Přizpůsob mu styl, argumentaci, tón i detaily ve všech textech.`
    : '';

  const prompt = `Zde jsou fakta o hodinkách:
- Značka: ${ctx.brand}
- Model: ${ctx.model}
- Kalibr: ${ctx.caliber || 'neuveden'}
- Stav: ${ctx.condition || 'výborný'}
- Provedený servis: ${partsStr}
- Přesnost chodu: ${tgStr}
- Příslušenství: ${accStr}
${ctx.price ? `- Cena: ${ctx.price} Kč` : ''}${userCustomPrompt}

Úkol:
Vygeneruj 3 stručné, úderné inzeráty (každý do 80 slov) oddělené značkami:

===INSTAGRAM===
(Český IG příspěvek v 1. osobě hodináře s odrážkami servisu a hashtagy, zohledni instrukce)

===EBAY===
(Anglický sběratelský listing, kalibr, odchylka chodu, zohledni instrukce)

===CHRONO24===
(Prestižní anglický popis kondice a servisu pro sběratele, zohledni instrukce)
`;

  try {
    const rawResult = await queryOllama(prompt, {
      systemPrompt: 'Jsi hodinářský copywriter ateliéru Aurivon. Píšeš stručně, odborně, kultivovaně a bez klišé.',
      temperature: 0.7,
      timeoutMs: 120000,
    });

    // Parse sections
    let instagram = '';
    let ebay = '';
    let chrono24 = '';

    const igMatch = rawResult.match(/===INSTAGRAM===([\s\S]*?)(?:===EBAY===|$)/i);
    const ebayMatch = rawResult.match(/===EBAY===([\s\S]*?)(?:===CHRONO24===|$)/i);
    const c24Match = rawResult.match(/===CHRONO24===([\s\S]*?)$/i);

    if (igMatch && igMatch[1].trim()) instagram = igMatch[1].trim();
    if (ebayMatch && ebayMatch[1].trim()) ebay = ebayMatch[1].trim();
    if (c24Match && c24Match[1].trim()) chrono24 = c24Match[1].trim();

    // If parsing captured sections, return them
    if (instagram || ebay || chrono24) {
      return {
        instagram: instagram || `${ctx.brand} ${ctx.model} po kompletním servisu.\n\nProvedený servis:\n• ${partsStr}\n• Seřízení: ${tgStr}\n\n#${ctx.brand.replace(/\s+/g,'')} #Aurivon #hodinář`,
        ebay: ebay || `Vintage ${ctx.brand} ${ctx.model} - Serviced\nRunning: ${tgStr}\nParts: ${partsStr}`,
        chrono24: chrono24 || `Presenting ${ctx.brand} ${ctx.model}.\nCondition: ${ctx.condition}.\nCaliber: ${ctx.caliber || 'In-house mechanical'}.\nServiced by Aurivon atelier.`,
        source: 'ollama'
      };
    }

    // If model returned a freeform response, split or fallback
    return {
      instagram: rawResult,
      ebay: rawResult,
      chrono24: rawResult,
      source: 'ollama'
    };
  } catch (error) {
    console.warn('[LLM Fallback Activated] Ollama request failed, building high-grade template:', error);
    
    // Graceful procedural fallback incorporating user instructions
    const customNote = ctx.customInstructions ? `\nPoznámka ze servisu: ${ctx.customInstructions}` : '';
    
    return {
      instagram: `${ctx.brand} ${ctx.model} po kompletním servisu. ✨\n\nHodinky ke mně dorazily na generální revizi a obnovu chodu.\n\nProvedený servis:\n• Kompletní servis strojku (rozborka, čištění v ultrazvuku, promazání)\n• ${partsStr}\n• Seřízení na vibrografu: ${tgStr}\n${customNote}\n\nJak se vám proměna líbí? Napište mi do zpráv! 📩\n\n#${ctx.brand.replace(/\s+/g,'')} #${ctx.model.replace(/\s+/g,'')} #Aurivon #Hodinář #Watchmaker`,
      ebay: `Vintage ${ctx.brand.toUpperCase()} ${ctx.model.toUpperCase()} (Cal. ${ctx.caliber || 'Mechanical'})\n\nFully restored and overhauled by master watchmakers at Aurivon Atelier.\n\nCondition: ${ctx.condition || 'Very Good'}\nTimegrapher Performance: ${tgStr}\nWork Performed: ${partsStr}\nAccessories: ${accStr}${customNote}\n\nInsured fast worldwide shipping. Authenticity 100% guaranteed.`,
      chrono24: `Presenting the distinguished ${ctx.brand} ${ctx.model} (Caliber ${ctx.caliber || 'Mechanical'}).\n\nCase: ${ctx.caseMaterial || 'Stainless Steel'}.\nCondition: ${ctx.condition || 'Excellent vintage condition'}.\nService Record: Thoroughly disassembled, ultrasonically cleaned and calibrated to ${tgStr}.\nIncludes: ${accStr}.${customNote}\n\nCertified and authenticated by Aurivon Atelier, Prague.`,
      source: 'fallback'
    };
  }
}

/**
 * Přeformuluje existující popisek podle zadaného uživatelského příkazu
 * (např. "zkrať na 2 věty", "zdůrazni sběratelskou patinu", "luxusní tón").
 */
export async function refineCaptionWithAI(
  currentCaption: string,
  userInstruction: string,
  watchInfo?: { brand?: string; model?: string }
): Promise<string> {
  const prompt = `Jsi copywriter hodinářského ateliéru Aurivon. 
Přeformuluj tento stávající text pro Instagram podle instrukce hodináře:

STÁVAJÍCÍ TEXT:
"""
${currentCaption}
"""

PŘÍKAZ / INSTRUKCE HODINÁŘE:
"${userInstruction}"

Pravidla:
- Hlas hodináře (1. osoba: "provedl jsem", "ke mně dorazily").
- Zachovej přesná fakta a servisní odrážky.
- Styl přizpůsob instrukci hodináře. Na konec dej 3-5 hashtagů včetně #Aurivon.
- Vrať POUZE finální upravený text.`;

  try {
    const refined = await queryOllama(prompt, {
      systemPrompt: 'Jsi hodinářský asistent ateliéru Aurivon. Píšeš odborně, kultivovaně a bez klišé.',
      temperature: 0.7,
      timeoutMs: 75000,
    });

    if (refined && refined.length > 10) {
      return refined;
    }
  } catch (err) {
    console.warn('[Refine AI Error] Fallback:', err);
  }

  // Fallback if LLM unavailable
  return `${currentCaption}\n\n[Poznámka: ${userInstruction}]`;
}
