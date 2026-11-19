import { NextResponse } from 'next/server';
import { exchangeCode } from '@/lib/ebay';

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
  try {
    await exchangeCode(code);
    dest.searchParams.set('ebay', 'ok');
  } catch (err) {
    console.error('[eBay callback]', err instanceof Error ? err.message : err);
    dest.searchParams.set('ebay', 'error');
  }
  return NextResponse.redirect(dest);
}
