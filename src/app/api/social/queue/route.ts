import { NextRequest, NextResponse } from 'next/server';
import { getSlots, nextFreeSlots, occupiedDays, parseSlots, saveSlots } from '@/lib/postingQueue';

export const dynamic = 'force-dynamic';

/**
 * Fronta příspěvků.
 * GET ?assetId= → nastavení slotů, nejbližší volné sloty (bez dnů, kdy už jiný příspěvek jde ven)
 *                 a obsazené dny (pro varování „ten den už je příspěvek").
 * PUT { days: number[], time: "HH:MM" } → uloží sloty (0 = neděle … 6 = sobota).
 */
export async function GET(request: NextRequest) {
  const assetId = Number(request.nextUrl.searchParams.get('assetId')) || undefined;
  try {
    const [slots, next, busy] = await Promise.all([getSlots(), nextFreeSlots(4, assetId), occupiedDays(assetId)]);
    return NextResponse.json({
      slots,
      next: next.map(d => d.toISOString()),
      busy: Object.fromEntries(busy),
    });
  } catch (err) {
    console.error('[Queue]', err);
    return NextResponse.json({ error: 'Frontu se nepodařilo načíst' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const cfg = parseSlots(await request.json().catch(() => null));
  if (!cfg) return NextResponse.json({ error: 'Vyberte aspoň jeden den a čas ve tvaru HH:MM' }, { status: 400 });
  await saveSlots(cfg);
  return NextResponse.json({ success: true, slots: cfg });
}
