import { NextRequest, NextResponse } from 'next/server';
import { renderCarousel, type CarouselOptions } from '@/lib/carousel';

export const runtime = 'nodejs';

/** Vyrobí (znovu) slidy carouselu: { assetId, options?: { cover, title, subtitle, end } } → aktualizovaný podklad. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const assetId = Number(body?.assetId);
  if (!Number.isInteger(assetId) || assetId <= 0 || assetId >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné assetId' }, { status: 400 });
  const o = body?.options ?? {};
  const options: Partial<CarouselOptions> = {};
  if (typeof o.cover === 'boolean') options.cover = o.cover;
  if (typeof o.end === 'boolean') options.end = o.end;
  if (typeof o.title === 'string') options.title = o.title.slice(0, 40);
  if (typeof o.subtitle === 'string') options.subtitle = o.subtitle.slice(0, 60);
  try {
    const asset = await renderCarousel(assetId, options);
    return NextResponse.json({ success: true, asset });
  } catch (err) {
    console.error('[carousel] slidy selhaly:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Slidy se nepodařilo vyrobit' }, { status: 409 });
  }
}
