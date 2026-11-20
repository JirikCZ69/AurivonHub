/**
 * Popisek příspěvku na Instagram — jen pravdivá tvrzení.
 *
 * AI napíše krátký příběh v 1. osobě (uživatel 2026-11-18: „Ruské hodinky Pobeda z pochromované mosazi,
 * udělal jsem na nich…"): jaké hodinky to jsou a co jsem na nich udělal — výhradně z fakt zakázky,
 * z názvů natáčení (hodinář je pojmenoval podle práce: „Olejování", „Regulace"…) a z kapitol, které reel ukazuje.
 * Pak otázka, řádek s odkazem v biu, hashtagy. Bez AI: věcné bloky „Provedený servis:" / „Ve videu:".
 * Věty od AI, které zmiňují práci nebo údaj bez opory ve faktech (ultrazvuk, mazání, seřízení, rok…),
 * se vyřadí (checkClaims). Raději kratší text než nepravdivý.
 */
import type { MarketingAsset, Zakazka } from '@/generated/prisma/client';
import { AURIVON_SYSTEM_RULES, formatWatchFacts, queryLLM, type WatchFacts } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';
import { SERVICE_PHASES } from '@/lib/servicePhases';
import { withCustomerTexts } from '@/lib/customerTexts';

export const BIO_LINE = 'Víc na webu Aurivon, odkaz najdete v biu.';

/** Tvrzení, která AI smí napsat jen tehdy, když je opora ve faktech (klíč = co hledat ve větě, opora = co musí být ve faktech). */
const CLAIMS: { label: string; claim: RegExp; support: RegExp }[] = [
  { label: 'ultrazvuk', claim: /ultrazvuk/i, support: /ultrazvuk/i },
  { label: 'čištění', claim: /(čist|čišt|myt[ií]|vymyt)/i, support: /(čist|čišt|ultrazvuk|myt)/i },
  { label: 'mazání', claim: /(maz[aá]n|namaz|promaz|olej|mazív)/i, support: /(maz|olej)/i },
  { label: 'seřízení', claim: /(seříz|seřiz|regul|vibrograf|přesnost|odchylk|amplitud|beat)/i, support: /(seříz|seřiz|regul|vibrograf|amplitud|s\/d)/i },
  { label: 'výměna dílu', claim: /(vyměn|výměn|nov[ýáéou] (díl|pero|sklíčko|korunk|řemín)|náhradn)/i, support: /(výměn|vyměn|nov)/i },
  { label: 'oprava', claim: /(oprav|opraven)/i, support: /oprav/i },
  { label: 'leštění', claim: /(lešt|vylešt|renovac|zrenov)/i, support: /(lešt|renov)/i },
  { label: 'sestavení', claim: /(sestav|složil|složen|smontov|montáž)/i, support: /(sestav|sklád|složen|montáž)/i },
  { label: 'vodotěsnost', claim: /vodotěs/i, support: /vodotěs/i },
  { label: 'rok výroby', claim: /\b(1[89]\d\d|20[0-2]\d)\b|let[aá] (staré|starý)|\d+ let/i, support: /\b(1[89]\d\d|20[0-2]\d)\b/ },
  { label: 'původnost', claim: /(originál|původní)/i, support: /(originál|původní)/i },
];

/** Odstraní věty s tvrzením bez opory ve faktech. Vrací vyčištěný text a seznam vyřazených tvrzení. */
export function checkClaims(text: string, factsText: string): { text: string; removed: string[] } {
  const removed: string[] = [];
  const lines = text.split('\n').map(line => {
    const sentences = line.match(/[^.!?]+[.!?]*\s*/g) ?? [line];
    return sentences.filter(sentence => {
      const bad = CLAIMS.find(c => c.claim.test(sentence) && !c.support.test(factsText));
      if (bad) removed.push(`${bad.label}: „${sentence.trim()}"`);
      return !bad;
    }).join('').trim();
  });
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), removed };
}

/** Kapitoly servisu, které hotový reel ukazuje (z kontroly kvality posledního renderu). */
export function phasesShown(asset: Pick<MarketingAsset, 'kontrola_json'>): string[] {
  try {
    const texts: { kind: string; text: string; source?: string | null }[] = JSON.parse(asset.kontrola_json || '{}').texts ?? [];
    const phases = texts.filter(t => t.kind === 'caption' && t.source === 'phase').map(t => t.text)
      .filter(t => (SERVICE_PHASES as readonly string[]).includes(t));
    return [...new Set(phases)];
  } catch { return []; }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const hashtag = (v: string | null | undefined) => {
  const t = (v || '').replace(/[^\p{L}\p{N}]/gu, '');
  return t ? `#${t.charAt(0).toUpperCase()}${t.slice(1).toLowerCase()}` : null;
};

export interface CaptionResult { caption: string; hashtags: string; note: string | null; removed: string[] }

/**
 * Popisek pro reel / karusel zakázky. `phases` = co reel ukazuje (prázdné u karuselu nebo bez videa).
 * Při nedostupné AI vrátí věcný popisek jen z fakt (note to přizná).
 */
export async function generatePostCaption(
  order: Zakazka & Parameters<typeof factsFromOrder>[0],
  opts: { type: 'REEL' | 'CAROUSEL'; phases?: string[]; sessions?: string[]; prompt?: string },
): Promise<CaptionResult> {
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  order = withCustomerTexts(order);
  // Na Instagram cena nikdy nejde (jen odkaz na web) — AI ji proto ani nedostane.
  const facts: WatchFacts = { ...factsFromOrder(order), price: null };
  const phases = opts.phases ?? [];
  // Natáčení pojmenovaná hodinářem = práce, které na hodinkách skutečně dělal (i když je reel neukazuje).
  const sessions = [...new Set((opts.sessions ?? []).map(s => s.trim()).filter(Boolean))];
  const watch = [order.znacka, order.model].filter(Boolean).map(v => v!.charAt(0).toUpperCase() + v!.slice(1)).join(' ');
  const factsText = `${formatWatchFacts(facts)}\n${phases.join(', ')}\n${sessions.join(', ')}`;

  const prompt = `Napiš popisek k Instagram ${opts.type === 'REEL' ? 'Reelu (video z mého ponku)' : 'karuselu fotek'} v češtině.
Fakta o hodinkách (jediný zdroj — nic dalšího netvrď):
${formatWatchFacts(facts)}
${sessions.length ? `Natáčení, která jsem při servisu pojmenoval (= práce, které jsem dělal): ${sessions.join(', ')}.` : ''}
${phases.length ? `Ve videu je vidět: ${phases.map(lowerFirst).join(', ')}.` : ''}
${opts.prompt ? `Pokyn hodináře: "${opts.prompt}"` : ''}

Vrať POUZE JSON: {"pribeh": "2–4 věty v 1. osobě", "otazka": "jedna otázka pro čtenáře (vykání)"}
Příběh piš přirozeně, jako hodinář, který vypráví, co dělal, např.:
„Sovětské hodinky Pobeda z pochromované mosazi. Udělal jsem na nich kompletní servis: rozebral jsem strojek, vyčistil…"
Pravidla (mají přednost před obecnou šablonou Instagramu):
- První věta: jaké hodinky to jsou — značka${watch ? ` (${watch})` : ''}, materiál pouzdra správně skloňovaný, kalibr jen když je ve faktech. Model nevymýšlej.
- Zemi původu značky (sovětské, švýcarské…) uveď jen tehdy, když ji znáš s jistotou; jinak ji vynech.
- Pak co jsem na hodinkách udělal — POUZE práce z fakt, z názvů natáčení a z toho, co je ve videu. Nic nepřidávej (výměny, měření, leštění jen když jsou ve faktech).
- Práce piš obyčejnými slovesy, každou jen jednou a v pořadí servisu: rozebral (ručičky, ciferník, strojek) → vyčistil → naolejoval → složil → seřídil. Nepřepisuj názvy kapitol jako podstatná jména („provedl čištění", „pustil se do montáže") a nepiš „opět".
- Spisovná čeština, krátké věty; každé sloveso musí dávat smysl (strojek se rozebírá, ne „rozchází").
- Nevymýšlej rok výroby, stáří, stav, odkud hodinky jsou ani příběh majitele.
- Bez odrážek a hashtagů, bez emoji nebo nejvýš jedno. Žádná klišé („skvělá příležitost", „jedinečný skvost"), žádná cena.`;

  const worksBlock = facts.works?.length ? `Provedený servis:\n${facts.works.map(w => `• ${w.charAt(0).toUpperCase()}${w.slice(1)}`).join('\n')}` : '';
  const videoBlock = opts.type === 'REEL' && phases.length ? `Ve videu: ${phases.map(lowerFirst).join(' → ')}.` : '';
  const tags = [hashtag(order.znacka), hashtag(order.model ? `${order.znacka}${order.model}` : null), '#Aurivon', '#hodinar', '#watchmaker']
    .filter((t, i, a): t is string => !!t && a.indexOf(t) === i).slice(0, 5).join(' ');

  let story = '';
  let question = '';
  let note: string | null = null;
  let removed: string[] = [];
  try {
    const { text } = await queryLLM(prompt, { systemPrompt: AURIVON_SYSTEM_RULES, temperature: 0.6, timeoutMs: 20000, jsonFormat: true });
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) as { pribeh?: string; otazka?: string } : {};
    const checked = checkClaims([parsed.pribeh, parsed.otazka].map(v => String(v ?? '').replace(/\s*\n+\s*/g, ' ').trim()).join('\n'), factsText);
    removed = checked.removed;
    [story, question] = checked.text.split('\n').concat(['', '']);
    if (removed.length) note = `Vyřazeno tvrzení bez opory v zakázce (${removed.map(r => r.split(':')[0]).join(', ')}).`;
  } catch (err) {
    note = 'AI není dostupná — popisek je jen z údajů zakázky, doplňte ho ručně.';
    console.warn('[CAPTION]', err instanceof Error ? err.message : err);
  }

  // Příběh od AI práci už vypráví; bez něj (AI nedostupná / vše vyřazeno) věcné bloky z dat zakázky.
  const parts = story.trim() ? [story, question] : [watch, worksBlock, videoBlock, question];
  const caption = [...parts, BIO_LINE].map(s => (s || '').trim()).filter(Boolean).join('\n\n');
  return { caption, hashtags: tags, note, removed };
}
