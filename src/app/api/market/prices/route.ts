import { NextResponse } from 'next/server';
import { askingPrices, priceHistory } from '@/lib/marketPrices';
import { EbayError } from '@/lib/ebay';

export const dynamic = 'force-dynamic';

/** POST { q, refresh? } — inzerované ceny na eBay.de (cache 24 h) + vývoj mediánu z dřívějších dotazů. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const q = typeof body?.q === 'string' ? body.q : '';
  try {
    const stats = await askingPrices(q, body?.refresh === true);
    return NextResponse.json({ stats, history: await priceHistory(q) });
  } catch (err) {
    if (err instanceof EbayError) return NextResponse.json({ error: err.message }, { status: err.status });
    const msg = err instanceof Error ? err.message : 'Hledání selhalo';
    console.warn('[Prices]', msg);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
