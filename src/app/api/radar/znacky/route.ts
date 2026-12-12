import { NextResponse } from 'next/server';
import { radarSuggestions } from '@/lib/radar/suggest';

export const dynamic = 'force-dynamic';

/** Watch Radar: navržené značky (zisk nákup nefunkčního → prodej po opravě, prodejnost, nabídka). Jen z DB. */
export async function GET() {
  try {
    return NextResponse.json(await radarSuggestions(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Radar] značky:', err);
    return NextResponse.json({ error: 'Navržené značky se nepodařilo spočítat' }, { status: 500 });
  }
}
