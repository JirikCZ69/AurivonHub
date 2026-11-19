import { NextResponse } from 'next/server';
import { applyRecommendation, getReelLearning, LearningError, revertLast } from '@/lib/reelLearning';

export const dynamic = 'force-dynamic';

/** Samo-učení střihu reelů: stav, návrhy s čísly, výchozí hodnoty a historie změn. */
export async function GET() {
  return NextResponse.json(await getReelLearning(), { headers: { 'Cache-Control': 'no-store' } });
}

/** apply { key, value } — schválit návrh (value = navržená hodnota, kterou hodinář viděl) · revert — vrátit poslední změnu. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { action?: string; key?: string; value?: number | string };
  try {
    if (body.action === 'apply') {
      if (!body.key || body.value === undefined) return NextResponse.json({ error: 'Chybí návrh' }, { status: 400 });
      await applyRecommendation(body.key, body.value);
    } else if (body.action === 'revert') {
      await revertLast();
    } else {
      return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
    }
    return NextResponse.json(await getReelLearning());
  } catch (e) {
    if (e instanceof LearningError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[ReelLearning]', e);
    return NextResponse.json({ error: 'Akce se nepovedla' }, { status: 500 });
  }
}
