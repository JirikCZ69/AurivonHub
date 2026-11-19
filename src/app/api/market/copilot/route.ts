import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { LLMUnavailableError, queryLLM } from '@/lib/llm';

/**
 * Sourcing Copilot: rozbor vloženého inzerátu a návrh vyjednávací zprávy.
 * Pracuje jen s textem inzerátu a tržními daty z tabulky MarketData — žádné vymyšlené ceny.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const listing = typeof body?.listing === 'string' ? body.listing.trim() : '';
  if (listing.length < 20) return NextResponse.json({ error: 'Vložte text inzerátu (alespoň pár vět).' }, { status: 400 });
  if (listing.length > 8000) return NextResponse.json({ error: 'Text inzerátu je příliš dlouhý (max. 8000 znaků).' }, { status: 400 });

  // Kontext jen ze skutečných dat: vlastní prodeje a nákupy + poslední inzerované ceny z eBay (Profit AI → Hledat).
  const [own, snaps] = await Promise.all([
    prisma.zakazka.findMany({
      where: { OR: [{ nakupni_cena: { not: null } }, { prodano_za: { not: null } }] },
      include: { dily: true }, orderBy: { id: 'desc' }, take: 40,
    }),
    prisma.marketPriceSnapshot.findMany({ orderBy: { vytvoreno: 'desc' }, take: 40 }),
  ]);
  const ownTable = own.map(z => {
    const parts = z.dily.reduce((a, d) => a + (d.cena_kus_zapoctena ?? 0) * d.mnozstvi, 0);
    return `${z.znacka} ${z.model || ''}: nákup ${z.nakupni_cena ?? '?'} Kč, díly ${parts} Kč, ostatní ${z.naklady_ostatni ?? 0} Kč` +
      (z.prodano_za != null ? `, prodáno za ${z.prodano_za} ${z.prodano_mena || 'CZK'}${z.prodano_kanal ? ` (${z.prodano_kanal})` : ''}` : ', zatím neprodáno');
  }).join('\n');
  const seen = new Set<string>();
  const ebayTable = snaps.filter(s => !seen.has(s.dotaz) && seen.add(s.dotaz)).map(s =>
    `„${s.dotaz}": ${s.pocet} inzerátů na eBay.de, ` + (s.median_eur != null ? `medián inzerované ceny ${Math.round(s.median_eur)} € (bez poštovného)` : 'málo dat na medián') +
    ` — stav k ${s.vytvoreno.toLocaleDateString('cs-CZ')}`).join('\n');

  const prompt = `Jsi nákupní poradce hodinářského ateliéru Aurivon (vintage mechanické hodinky, servis a další prodej).

INZERÁT (od prodejce):
"""
${listing}
"""

VLASTNÍ NÁKUPY A PRODEJE ATELIÉRU (skutečná čísla):
${ownTable || '(zatím žádné)'}

INZEROVANÉ CENY NA EBAY.DE (aktivní nabídky, NE prodejní ceny):
${ebayTable || '(žádné — hodinář může v Profit AI → Hledat načíst ceny pro tento model)'}

Úkol (česky, stručně, odrážky). Nevymýšlej žádná čísla — co v datech není, výslovně napiš, že chybí:
1. Varovné signály z textu a popisu: přebarvený ciferník (redial), cizí díly / skládačka, chybějící díly, neověřený chod, nejasné fotky. Jen to, co z textu opravdu plyne, a co si vyžádat od prodejce.
2. Maximální nákupní cena jako vzorec s dosazenými vstupy: max = (cena, za kterou to reálně prodám) − servis a díly − marže. Cenu prodeje ber primárně z vlastních prodejů téhož modelu, inzerované ceny eBay jen jako horní odhad. Když vstup chybí, nech ho jako proměnnou a řekni, co doplnit.
3. Krátká zdvořilá zpráva prodejci (v jazyce inzerátu) s dotazy na nejasné body.`;

  try {
    const { text, source } = await queryLLM(prompt, { temperature: 0.4, timeoutMs: 25000 });
    return NextResponse.json({ result: text, source });
  } catch (error) {
    if (error instanceof LLMUnavailableError) {
      return NextResponse.json({ error: 'AI teď není dostupná.' }, { status: 503 });
    }
    console.error('[Copilot]', error);
    return NextResponse.json({ error: 'Analýza selhala' }, { status: 500 });
  }
}
