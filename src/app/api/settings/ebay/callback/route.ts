import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { EBAY_STATE_COOKIE, exchangeCode } from '@/lib/ebay';

export const dynamic = 'force-dynamic';

/**
 * Návrat ze souhlasu na eBay, pokud je v RuName jako „accept URL" nastavená adresa Hubu.
 * (Jinak se adresa po souhlasu vloží ručně v Nastavení → eBay.) Route je za přihlášením.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const dest = new URL('/settings', url);
  if (!code) {
    dest.searchParams.set('ebay', 'denied');
    return NextResponse.redirect(dest);
  }
  // Ochrana proti podstrčenému odkazu: state musí sedět s cookie z tlačítka „Propojit".
  const expected = (await cookies()).get(EBAY_STATE_COOKIE)?.value;
  if (!expected || url.searchParams.get('state') !== expected) {
    dest.searchParams.set('ebay', 'error');
    return NextResponse.redirect(dest);
  }
  try {
    await exchangeCode(code);
    dest.searchParams.set('ebay', 'ok');
  } catch (err) {
    console.error('[eBay callback]', err instanceof Error ? err.message : err);
    dest.searchParams.set('ebay', 'error');
  }
  const res = NextResponse.redirect(dest);
  res.cookies.set(EBAY_STATE_COOKIE, '', { path: '/api/settings/ebay', maxAge: 0 });
  return res;
}
