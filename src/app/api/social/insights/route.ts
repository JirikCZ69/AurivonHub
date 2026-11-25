import { NextRequest, NextResponse } from 'next/server';
import { refreshInsightsNow } from '@/lib/insights';

/** Ruční aktualizace statistik publikovaného příspěvku: { assetId } → aktuální metriky (nejvýš 1× za 5 min). */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const assetId = Number(body?.assetId);
  if (!Number.isInteger(assetId) || assetId <= 0 || assetId >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné assetId' }, { status: 400 });
  try {
    const metrics = await refreshInsightsNow(assetId);
    return NextResponse.json({ success: !metrics.error, metrics, error: metrics.error ?? undefined });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Statistiky se nepodařilo načíst' }, { status: 409 });
  }
}
