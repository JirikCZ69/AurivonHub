import { NextResponse } from 'next/server';
import { clientIp, clientLimitKey, decideOffer, isSameOrigin, OfferError, rateLimit } from '@/lib/offers';

export const dynamic = 'force-dynamic';

const TOKEN_RE = /^[a-f0-9]{16,64}$/;

/**
 * Rozhodnutí zákazníka o nabídce (veřejné, jen přes sledovací token).
 * Ochrany: rate-limit na IP i token, jen JSON z naší stránky (Origin / Sec-Fetch-Site),
 * podepsaný decision token vázaný na verzi a obsah, atomický zápis (dvojí odeslání projde jen jednou).
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NextResponse.json({ error: 'Nenalezeno' }, { status: 404 });

  const ip = clientIp(request);
  if (!rateLimit(`offer-ip:${clientLimitKey(request)}`, 20, 10 * 60_000) || !rateLimit(`offer-tok:${token}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: 'Příliš mnoho pokusů — zkuste to prosím za pár minut' }, { status: 429 });
  }
  if (!(request.headers.get('content-type') || '').includes('application/json') || !isSameOrigin(request)) {
    return NextResponse.json({ error: 'Požadavek odmítnut' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Neplatný požadavek' }, { status: 400 }); }

  try {
    const res = await decideOffer(token, body as never, { ip, ua: request.headers.get('user-agent') || '' });
    return NextResponse.json({ ok: true, ...res }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof OfferError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[Track offer]', err);
    return NextResponse.json({ error: 'Chyba serveru — zkuste to prosím znovu' }, { status: 500 });
  }
}
