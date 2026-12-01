import { NextResponse } from 'next/server';
import { radarBusy, radarStatus, radarTick } from '@/lib/radar/collector';

export const dynamic = 'force-dynamic';

/** Watch Radar: stav sběru (zdroje, počty nabídek a prodejů). Jen z DB, bez volání Aukra / eBay. */
export async function GET() {
  try {
    return NextResponse.json(await radarStatus(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Radar]', err);
    return NextResponse.json({ error: 'Stav radaru se nepodařilo načíst' }, { status: 500 });
  }
}

/** POST { action: 'run' } — spustí sběr hned (na pozadí; průchod zdroji, i když ještě není „na řadě"). */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (body?.action !== 'run') return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
  if (radarBusy()) return NextResponse.json({ started: false, busy: true });
  radarTick({ force: true }).then(r => {
    if (!r.busy) console.log(`[Radar] Ruční běh: ${r.log.join(' | ') || 'nic k práci'}`);
  }).catch(err => console.error('[Radar] Ruční běh:', err));
  return NextResponse.json({ started: true, busy: true });
}
