import { NextResponse } from 'next/server';
import { getPublishAlerts } from '@/lib/publishAlerts';

export const dynamic = 'force-dynamic';

/** Problémy s publikací pro lištu nahoře (bez vedlejších efektů, UI ji čte každou minutu). */
export async function GET() {
  try {
    return NextResponse.json({ alerts: await getPublishAlerts() });
  } catch (err) {
    console.error('[Alerts]', err);
    return NextResponse.json({ alerts: [] });
  }
}
