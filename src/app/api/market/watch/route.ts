import { NextResponse } from 'next/server';
import { addWatch, getAssumptions, refreshWatch, removeWatch, setAssumptions, watchBoard } from '@/lib/marketWatch';

export const dynamic = 'force-dynamic';

/** Profit AI → Trh: sledované modely s cenami z eBay.de (jen z DB, bez volání eBay). */
export async function GET() {
  try {
    return NextResponse.json(await watchBoard(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Watch]', err);
    return NextResponse.json({ error: 'Trh se nepodařilo načíst' }, { status: 500 });
  }
}

/**
 * POST { action }:
 *  - add { q } → přidá model a hned načte jeho ceny,
 *  - remove { q },
 *  - assume { servis?, poplatkyPct?, cilZisk? },
 *  - refresh → obnoví zastaralé modely (starší ~20 h).
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const action = body?.action;
  try {
    if (action === 'add') {
      const q = await addWatch(String(body.q ?? ''));
      const r = await refreshWatch({ only: q });
      return NextResponse.json({ ...(await watchBoard()), errors: r.errors });
    }
    if (action === 'remove') { await removeWatch(String(body.q ?? '')); return NextResponse.json(await watchBoard()); }
    if (action === 'assume') {
      const num = (v: unknown) => (v === '' || v == null ? undefined : Number(v));
      for (const [v, max, label] of [[num(body.servis), 1_000_000, 'Servis'], [num(body.poplatkyPct), 60, 'Poplatky'], [num(body.cilZisk), 1_000_000, 'Cílový zisk']] as const) {
        if (v !== undefined && !(v >= 0 && v <= max)) return NextResponse.json({ error: `${label}: zadejte číslo od 0 do ${max.toLocaleString('cs-CZ')}` }, { status: 400 });
      }
      await setAssumptions({ servis: num(body.servis), poplatkyPct: num(body.poplatkyPct), cilZisk: num(body.cilZisk) });
      return NextResponse.json({ ...(await watchBoard()), assume: await getAssumptions() });
    }
    if (action === 'refresh') {
      const r = await refreshWatch();
      return NextResponse.json({ ...(await watchBoard()), errors: r.errors, refreshed: r.refreshed });
    }
    return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Akce selhala';
    console.warn('[Watch]', msg);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
