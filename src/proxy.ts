import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { AGENT_KEY_HEADER, SESSION_COOKIE, verifyAgentKey, verifySessionToken } from '@/lib/auth';
import { isCrossSiteWrite, isPrivateRequest, publicTarget } from '@/lib/publicGate.mjs';

/**
 * Brána celé aplikace (druhá vrstva; první je scripts/hub-server.mjs před Next.js).
 *
 *  1. Požadavek z internetu (tunel, Funnel, cizí Host) smí jen na přesný seznam v lib/publicGate.mjs, jinak 404.
 *  2. Z tohoto PC a z Tailscale je bez přihlášení (nebo klíče skriptů) dostupné jen:
 *     přihlášení, zákaznická stránka /track, podepsané odkazy pro Instagram a eBay a ikony.
 */
const PUBLIC_PATHS = new Set(['/login', '/api/auth/login', '/api/auth/logout']);
const PUBLIC_PREFIXES = ['/track/', '/api/track/', '/api/media/public/'];
const PUBLIC_FILES = new Set(['/manifest.json', '/robots.txt', '/logo.webp', '/logo.png']);

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname) || PUBLIC_FILES.has(pathname)) return true;
  // Jen ikony přímo v kořeni: přípona v cestě nesmí odemknout API ani stránky (/api/orders/5.png).
  if (/^\/(?:favicon|icon|apple-icon|apple-touch-icon)[\w-]*\.(?:ico|png|webp)$/.test(pathname)) return true;
  return PUBLIC_PREFIXES.some(p => pathname.startsWith(p));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const headers = Object.fromEntries(request.headers);
  if (!isPrivateRequest(headers)) {
    const raw = new URL(request.url);
    return publicTarget(request.method, raw.pathname + raw.search)
      ? NextResponse.next()
      : new NextResponse('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  if (isCrossSiteWrite(request.method, headers)) return NextResponse.json({ error: 'Požadavek z cizí stránky odmítnut' }, { status: 403 });

  if (isPublic(pathname)) return NextResponse.next();

  if (verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value) || verifyAgentKey(request.headers.get(AGENT_KEY_HEADER))) {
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
  // Mimo proxy jen:
  //  - statické buildy,
  //  - upload routy: proxy bufferuje tělo jen do 10 MB a zbytek TIŠE zahodí (videa z iPhonu by
  //    se uložila useknutá). Tyto routy si přihlášení ověřují samy (isRequestAuthorized).
  matcher: ['/((?!_next/static/|api/drop/upload$|api/recordings/upload/[^/]+$|api/orders/[^/]+/photos$).*)'],
};
