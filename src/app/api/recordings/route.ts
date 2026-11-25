import { NextRequest, NextResponse } from 'next/server';
import { createSession, recordingSummaries } from '@/lib/recordings';
import { UploadError } from '@/lib/uploads';

export const dynamic = 'force-dynamic';

/** GET /api/recordings?orderId=14 — natáčení zakázky, jejich videa a stav přípravy. */
export async function GET(request: NextRequest) {
  const orderId = Number(request.nextUrl.searchParams.get('orderId'));
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) return NextResponse.json({ error: 'Chybí orderId' }, { status: 400 });
  return NextResponse.json(await recordingSummaries(orderId));
}

/** POST { orderId, nazev?, studio? } — nové natáčení (Studio při odpočtu, iPhone Drop pro video bez značek). */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const orderId = Number(body?.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) return NextResponse.json({ error: 'Chybí orderId' }, { status: 400 });
  try {
    const z = await createSession(orderId, typeof body?.nazev === 'string' ? body.nazev : null, body?.studio === true);
    return NextResponse.json({ recording: { id: z.id, nazev: z.nazev } });
  } catch (err) {
    if (err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
