import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { AGENT_KEY_HEADER, SESSION_COOKIE, verifyAgentKey, verifySessionToken } from '@/lib/auth';

/**
 * Brána celé aplikace. Bez platné session (nebo agent klíče pro skripty na PC)
 * se dovnitř nedostane žádná stránka ani API — Hub běží na 0.0.0.0 a je vidět v LAN/Tailscale.
 *
 * Veřejné zůstává jen:
 *  - přihlášení (/login, /api/auth/*),
 *  - klientský portál (/track/<token>, /api/track/<token>[/protocol]) chráněný 128bit tokenem,
 *  - fotky zakázek (/uploads/*) — portál je zobrazuje; názvy souborů jsou náhodné,
 *  - podepsané časově omezené odkazy na videa pro Meta (/api/media/public/*),
 *  - statické soubory PWA.
 */
const PUBLIC_PREFIXES = [
  '/login', '/api/auth/', '/track/', '/api/track/', '/uploads/',
  '/api/media/public/', // podepsané odkazy pro Meta Graph API (HMAC + expirace ověřuje route)
];
const PUBLIC_FILES = new Set([
  '/manifest.json', 
  '/apple-touch-icon.png', 
  '/favicon.ico', 
  '/icon.png', 
  '/apple-icon.png', 
  '/logo.webp', 
  '/logo.png',
  '/favicon-16.webp', 
  '/favicon-32.webp', 
  '/favicon-48.webp', 
  '/favicon-180.webp',
  '/favicon-32.png'
]);

function isPublic(pathname: string): boolean {
  if (PUBLIC_FILES.has(pathname)) return true;
  // Jen soubory přímo v kořeni webu: přípona v cestě nesmí odemknout API ani stránky (/api/orders/5.png).
  if (/^\/[\w-]+\.(ico|png|webp|svg)$/.test(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  const session = verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (session || verifyAgentKey(request.headers.get(AGENT_KEY_HEADER))) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });
  }

  const loginUrl = new URL('/login', request.url);
  if (pathname !== '/' && pathname !== '/login') loginUrl.searchParams.set('next', pathname + search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Mimo proxy:
  //  - statické buildy a optimalizované obrázky,
  //  - upload routy: proxy bufferuje tělo jen do 10 MB a zbytek TIŠE zahodí (videa z iPhonu by
  //    se uložila useknutá). Tyto routy si přihlášení ověřují samy (isRequestAuthorized).
  matcher: ['/((?!_next/static|_next/image|api/drop/upload|api/recordings/upload|api/orders/[^/]+/photos).*)'],
};
