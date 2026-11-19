import { NextResponse } from 'next/server';
import { buildBrief, snoozeItem } from '@/lib/morningBrief';

export const dynamic = 'force-dynamic';

/** Ranní přehled Profit AI (jen z vlastní DB). */
export async function GET() {
  try {
    return NextResponse.json(await buildBrief(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Brief]', err);
    return NextResponse.json({ error: 'Přehled se nepodařilo sestavit' }, { status: 500 });
  }
}

/** POST { snooze: key } — odložit položku do zítřejšího rána. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const key = typeof body?.snooze === 'string' ? body.snooze.trim() : '';
  if (!key) return NextResponse.json({ error: 'Chybí klíč položky' }, { status: 400 });
  await snoozeItem(key);
  return NextResponse.json({ ok: true });
}
