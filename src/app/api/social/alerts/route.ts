import { NextResponse } from 'next/server';
import { getPublishAlerts } from '@/lib/publishAlerts';
import { getOrderAlerts } from '@/lib/orderAlerts';

export const dynamic = 'force-dynamic';

/** Upozornění pro lištu nahoře: problémy s publikací + rozhodnutí zákazníků (bez vedlejších efektů, UI ji čte každou minutu). */
export async function GET() {
  const [pub, ord] = await Promise.all([
    getPublishAlerts().catch((err) => { console.error('[Alerts] publish', err); return []; }),
    getOrderAlerts().catch((err) => { console.error('[Alerts] orders', err); return []; }),
  ]);
  return NextResponse.json({ alerts: [...ord, ...pub] });
}
