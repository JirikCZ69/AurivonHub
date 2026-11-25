import { NextResponse } from 'next/server';
import { queryLLM } from '@/lib/llm';

/** Oprava překlepů nemůže text výrazně prodloužit; jinak AI odpovídá na něco jiného a platí původní text. */
const plausible = (input: string, output: unknown) =>
  (typeof output === 'string' && output.trim() && output.length <= input.length * 1.5 + 40 ? output.trim() : input);
/** Výstup AI: jen pole, která jsme poslali, jen text a jen rozumná délka. */
function onlyCorrections(input: Record<string, string>, output: unknown): Record<string, string> {
  const o = output && typeof output === 'object' ? output as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, plausible(v, Object.hasOwn(o, k) ? o[k] : v)]));
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const text = typeof body?.text === 'string' ? body.text as string : undefined;
    const fields = body?.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields as Record<string, unknown> : undefined;
    // Náklady a zneužití: jen krátké texty a známý počet polí.
    if ((text && text.length > 10_000) || (fields && (Object.keys(fields).length > 20 || JSON.stringify(fields).length > 20_000))) {
      return NextResponse.json({ error: 'Text je příliš dlouhý' }, { status: 413 });
    }

    if (!text && (!fields || Object.keys(fields).length === 0)) {
      return NextResponse.json({ error: 'Chybí text nebo pole k opravě' }, { status: 400 });
    }

    if (fields) {
      const activeFields: Record<string, string> = {};
      for (const [k, v] of Object.entries(fields)) {
        if (typeof v === 'string' && v.trim()) {
          activeFields[k] = v.trim();
        }
      }

      if (Object.keys(activeFields).length === 0) {
        return NextResponse.json({ fields: {} });
      }

      const prompt = `Jsi precizní korektor češtiny pro luxusní hodinářský ateliér Aurivon. Uživatel píše rychle a bez háčků a čárek (bez diakritiky).
Tvým úkolem je doplnit správnou českou diakritiku, velká počáteční písmena u jmen a názvů a opravit překlepy.
Pravidla:
- NIC nepřidávej, nevymýšlej ani nezkracuj. Zachovej přesný věcný význam a strukturu.
- Jména osob (např. zákazník): doplň správnou českou diakritiku a velká počáteční písmena (např. "jiri podolsky" -> "Jiří Podolský", "tomas novak" -> "Tomáš Novák", "eliska dvorakova" -> "Eliška Dvořáková", "petr svec" -> "Petr Švec"). Řetězec "Interní Flip" neměň.
- Názvy a modely hodinek: u českých názvů/slov doplň diakritiku a velká písmena (např. "prim supina" -> "Prim Šupina", "traktor" -> "Traktor", "soudek" -> "Soudek", "letecke automaty" -> "Letecké automaty", "diplomat" -> "Diplomat", "sport" -> "Sport", "pavouk" -> "Pavouk"). Zahraniční názvy (Seiko, Speedmaster, Rolex, Submariner, Tissot, PR516, Citizen, Bullhead, Omega, Doxa atd.) zachovej přesně.
- Značka hodinek: první písmeno velké (např. "prim" -> "Prim", "seiko" -> "Seiko").
- Materiály a součástky: doplň diakritiku (např. "pochromovana mosaz" -> "Pochromovaná mosaz", "nerezova ocel" -> "Nerezová ocel", "zlato" -> "Zlato", "korunka s hridelkou" -> "Korunka s hřídelkou").
- Čísla (např. 68.4, 2824-2, 55, 36 mm), odborné zkratky (Cal., ref., DU, DD, BPH) zachovej přesně.
- U pole diagnostika: pokud je text rozdělený na řádky (\n), zachovej rozdělení na řádky – každá práce na svém řádku, velké písmeno na začátku řádku.
- Vrať POUZE platný JSON se stejnými klíči jako na vstupu a opravenými hodnotami.

Vstupní pole:
${JSON.stringify(activeFields)}`;

      let corrected: Record<string, string> = {};
      try {
        const { text: raw } = await queryLLM(prompt, { jsonFormat: true, temperature: 0.1, timeoutMs: 25000, preferFast: true });
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        corrected = onlyCorrections(activeFields, JSON.parse(jsonMatch ? jsonMatch[0] : raw));
      } catch (err) {
        console.warn('[AI fix-text fields error]:', err);
        return NextResponse.json({ error: 'AI oprava selhala' }, { status: 500 });
      }

      return NextResponse.json({ fields: corrected });
    }

    if (text) {
      const prompt = `Jsi precizní korektor češtiny pro luxusní hodinářský ateliér Aurivon. Uživatel píše rychle a bez háčků a čárek (bez diakritiky).
Doplň správnou českou diakritiku, velká počáteční písmena u jmen a názvů a oprav drobné překlepy.
Pravidla:
- NIC nepřidávej, nevymýšlej ani nezkracuj.
- Jména osob: doplň diakritiku a velká písmena (např. "jiri podolsky" -> "Jiří Podolský", "tomas novak" -> "Tomáš Novák").
- Modely a značky hodinek: doplň diakritiku u českých názvů (např. "prim supina" -> "Prim Šupina", "traktor" -> "Traktor", "letecke" -> "Letecké"), zahraniční názvy nech přesně (Seiko, Rolex, Omega).
- Materiály a součástky: doplň diakritiku (např. "pochromovana mosaz" -> "Pochromovaná mosaz", "nerezova ocel" -> "Nerezová ocel").
- Čísla, kalibry (Cal. 5626, 2824-2) nech přesně.
- Pokud je text víceřádkový, zachovej rozdělení na řádky.
- Vrať POUZE opravený text bez uvozovek a bez jakéhokoliv dalšího komentáře.

Text k opravě:
${text}`;

      let resultText = text;
      try {
        const { text: raw } = await queryLLM(prompt, { temperature: 0.1, timeoutMs: 25000, preferFast: true });
        resultText = raw;
      } catch (err) {
        console.warn('[AI fix-text single error]:', err);
        return NextResponse.json({ error: 'AI oprava selhala' }, { status: 500 });
      }

      return NextResponse.json({ text: plausible(text, resultText.trim()) });
    }

    return NextResponse.json({ error: 'Neplatný požadavek' }, { status: 400 });
  } catch (error) {
    console.error('Error in fix-text route:', error);
    return NextResponse.json({ error: 'Chyba serveru při opravě textu' }, { status: 500 });
  }
}
