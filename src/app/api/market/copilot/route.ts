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

  const market = await prisma.marketData.findMany({ orderBy: { last_updated: 'desc' }, take: 40 });
  const marketTable = market.map(m =>
    `${m.brand} ${m.model}${m.caliber ? ` (${m.caliber})` : ''}: průměr ${Math.round(m.avg_price_czk)} Kč` +
    `${m.unserviced_avg_price ? `, před servisem ${Math.round(m.unserviced_avg_price)} Kč` : ''}` +
    `${m.serviced_avg_price ? `, po servisu ${Math.round(m.serviced_avg_price)} Kč` : ''}` +
    `${m.part_out_value ? `, na díly ${Math.round(m.part_out_value)} Kč` : ''}` +
    `${m.franken_risk_score ? `, riziko skládačky ${m.franken_risk_score}/10` : ''}`
  ).join('\n');

  const prompt = `Jsi nákupní poradce hodinářského ateliéru Aurivon (vintage mechanické hodinky).

INZERÁT (od prodejce):
"""
${listing}
"""

TRŽNÍ DATA ATELIÉRU (jediný zdroj cen; když model v datech není, řekni to):
${marketTable || '(žádná tržní data)'}

Úkol (česky, stručně, odrážky):
1. Co z inzerátu plyne o stavu a rizicích (jen to, co v textu opravdu je).
2. Odhad férové nákupní ceny — pouze pokud jsou k modelu tržní data, jinak napiš, že data chybí.
3. Návrh zdvořilé vyjednávací zprávy prodejci (v jazyce inzerátu).`;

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
