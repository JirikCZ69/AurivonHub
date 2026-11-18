/**
 * Popisek příspěvku na Instagram — jen pravdivá tvrzení.
 *
 * Kód skládá strukturu sám, AI dodá jen „lidský" úvod a závěrečnou otázku:
 *   1. úvodní řádek + 1–2 věty (AI, z fakt zakázky a z toho, co je ve videu),
 *   2. „Provedený servis:" — odrážky PŘESNĚ z diagnostiky / dílů zakázky (žádné → sekce chybí),
 *   3. „Ve videu:" — kapitoly servisu, které reel skutečně ukazuje,
 *   4. otázka (AI), řádek s odkazem v biu, hashtagy.
 * Věty od AI, které zmiňují práci nebo údaj bez opory ve faktech (ultrazvuk, mazání, seřízení, rok…),
 * se vyřadí (checkClaims). Raději kratší text než nepravdivý.
 */
import type { MarketingAsset, Zakazka } from '@prisma/client';
import { AURIVON_SYSTEM_RULES, formatWatchFacts, queryLLM, type WatchFacts } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';
import { SERVICE_PHASES } from '@/lib/servicePhases';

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
  opts: { type: 'REEL' | 'CAROUSEL'; phases?: string[]; prompt?: string },
): Promise<CaptionResult> {
  // Na Instagram cena nikdy nejde (jen odkaz na web) — AI ji proto ani nedostane.
  const facts: WatchFacts = { ...factsFromOrder(order), price: null };
  const phases = opts.phases ?? [];
  const watch = [order.znacka, order.model].filter(Boolean).map(v => v!.charAt(0).toUpperCase() + v!.slice(1)).join(' ');
  const factsText = `${formatWatchFacts(facts)}\n${phases.join(', ')}`;

  const prompt = `Napiš úvod a závěr popisku k Instagram ${opts.type === 'REEL' ? 'Reelu (video z mého ponku)' : 'karuselu fotek'} v češtině.
Fakta o hodinkách (jediný zdroj — nic dalšího netvrď):
${formatWatchFacts(facts)}
${phases.length ? `Ve videu je vidět: ${phases.map(lowerFirst).join(', ')}.` : ''}
${opts.prompt ? `Pokyn hodináře: "${opts.prompt}"` : ''}

Vrať POUZE JSON: {"uvod": "1. řádek: ${watch || 'značka a model'} + krátký lákavý obrat (bez emoji nebo nejvýš jedno)", "text": "1–2 věty v 1. osobě", "otazka": "jedna otázka pro čtenáře (vykání)"}
Pravidla:
- Nepiš, jaké práce jsem provedl (čištění, mazání, seřízení, výměny, opravy…) — to doplním sám přesně podle zápisu.
- Nevymýšlej rok výroby, stáří, původ, stav ani příběh hodinek, pokud nejsou ve faktech.
- Můžeš psát o tom, co je ve videu vidět, a o značce/kalibru obecně jen tím, co je ve faktech.
- Žádná klišé („skvělá příležitost", „jedinečný skvost"), žádná cena.`;

  const worksBlock = facts.works?.length ? `Provedený servis:\n${facts.works.map(w => `• ${w.charAt(0).toUpperCase()}${w.slice(1)}`).join('\n')}` : '';
  const videoBlock = opts.type === 'REEL' && phases.length ? `Ve videu: ${phases.map(lowerFirst).join(' → ')}.` : '';
  const tags = [hashtag(order.znacka), hashtag(order.model ? `${order.znacka}${order.model}` : null), '#Aurivon', '#hodinar', '#watchmaker']
    .filter((t, i, a): t is string => !!t && a.indexOf(t) === i).slice(0, 5).join(' ');

  let intro = watch;
  let body = '';
  let question = '';
  let note: string | null = null;
  let removed: string[] = [];
  try {
    const { text } = await queryLLM(prompt, { systemPrompt: AURIVON_SYSTEM_RULES, temperature: 0.6, timeoutMs: 20000, jsonFormat: true });
    const m = text.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) as { uvod?: string; text?: string; otazka?: string } : {};
    const checked = checkClaims([parsed.uvod, parsed.text, parsed.otazka].map(v => String(v ?? '').trim()).join('\n'), factsText);
    removed = checked.removed;
    [intro, body, question] = checked.text.split('\n').concat(['', '', '']);
    intro = intro || watch;
    if (removed.length) note = `Vyřazeno tvrzení bez opory v zakázce (${removed.map(r => r.split(':')[0]).join(', ')}).`;
  } catch (err) {
    note = 'AI není dostupná — popisek je jen z údajů zakázky, doplňte ho ručně.';
    console.warn('[CAPTION]', err instanceof Error ? err.message : err);
  }

  const caption = [intro, body, worksBlock, videoBlock, question, BIO_LINE].map(s => s.trim()).filter(Boolean).join('\n\n');
  return { caption, hashtags: tags, note, removed };
}
