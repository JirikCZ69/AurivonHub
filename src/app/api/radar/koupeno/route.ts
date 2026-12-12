import { NextResponse } from 'next/server';
import { RadarBuyError, radarBought } from '@/lib/radar/bought';

export const dynamic = 'force-dynamic';

/** POST { id, cenaCzk } — „Koupil jsem": založí Flip zakázku s nákupní cenou (jednou na nabídku). */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const id = body?.id, cena = body?.cenaCzk;
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Neplatná nabídka' }, { status: 400 });
  if (typeof cena !== 'number' || !Number.isFinite(cena) || cena <= 0 || cena > 1_000_000) {
    return NextResponse.json({ error: 'Nákupní cena musí být kladné číslo (Kč).' }, { status: 400 });
  }
  try {
    const r = await radarBought(id, Math.round(cena));
    return NextResponse.json(r, { status: r.nova ? 201 : 200 });
  } catch (err) {
    if (err instanceof RadarBuyError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[Radar] koupeno:', err);
    return NextResponse.json({ error: 'Zakázku se nepodařilo založit' }, { status: 500 });
  }
}
