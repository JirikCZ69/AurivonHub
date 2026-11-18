import { NextRequest, NextResponse } from 'next/server';
import { getSlots, nextFreeSlots, occupiedDays, parseSlots, saveSlots } from '@/lib/postingQueue';
import { getAnalysis, isAuto, refreshBestTimes, setAuto } from '@/lib/bestTimes';

export const dynamic = 'force-dynamic';

/**
 * Fronta příspěvků.
 * GET ?assetId= → sloty, nejbližší volné sloty (bez dnů, kdy už jiný příspěvek jde ven), obsazené dny,
 *                 jestli se sloty nastavují automaticky a poslední rozbor statistik.
 * PUT { days, time }  → ruční sloty (0 = neděle … 6 = sobota); vypne automat.
 * PUT { auto: true }  → zapne automat a hned přepočítá ze statistik; { auto: false } ho jen vypne.
 * POST                → přepočítá ze statistik teď (při zapnutém automatu rovnou nastaví sloty).
 */
export async function GET(request: NextRequest) {
  const assetId = Number(request.nextUrl.searchParams.get('assetId')) || undefined;
  try {
    const [slots, next, busy, auto, analysis] = await Promise.all([
      getSlots(), nextFreeSlots(4, assetId), occupiedDays(assetId), isAuto(), getAnalysis(),
    ]);
    return NextResponse.json({ slots, next: next.map(d => d.toISOString()), busy: Object.fromEntries(busy), auto, analysis });
  } catch (err) {
    console.error('[Queue]', err);
    return NextResponse.json({ error: 'Frontu se nepodařilo načíst' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.auto === 'boolean') {
    await setAuto(body.auto);
    const analysis = body.auto ? await refreshBestTimes() : await getAnalysis();
    return NextResponse.json({ success: true, auto: body.auto, slots: await getSlots(), analysis });
  }
  const cfg = parseSlots(body);
  if (!cfg) return NextResponse.json({ error: 'Vyberte aspoň jeden den a čas ve tvaru HH:MM' }, { status: 400 });
  await saveSlots(cfg);
  await setAuto(false); // ruční volba má přednost — automat ji nepřepíše
  return NextResponse.json({ success: true, auto: false, slots: cfg });
}

export async function POST() {
  const analysis = await refreshBestTimes();
  return NextResponse.json({ success: !analysis.error, analysis, slots: await getSlots(), auto: await isAuto() });
}
