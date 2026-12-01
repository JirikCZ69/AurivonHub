import { NextResponse } from 'next/server';
import { parseQuery, radarList } from '@/lib/radar/list';

export const dynamic = 'force-dynamic';

/** Watch Radar: nabídky pro záložku Radar (kandidáti s oceněním / prodané kusy). Jen z DB. */
export async function GET(request: Request) {
  try {
    const q = parseQuery(new URL(request.url).searchParams);
    return NextResponse.json(await radarList(q), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Radar] výpis:', err);
    return NextResponse.json({ error: 'Nabídky radaru se nepodařilo načíst' }, { status: 500 });
  }
}
