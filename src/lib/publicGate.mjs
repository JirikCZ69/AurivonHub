/**
 * Hranice mezi internetem a Hubem. Používají ji scripts/hub-server.mjs (každý požadavek, ještě před Next.js),
 * scripts/public-gate.mjs (samostatný proces pro tunel) a src/proxy.ts (druhá vrstva).
 *
 * Výchozí stav = zakázáno: „soukromý“ je jen požadavek, který prokazatelně přišel z tohoto PC nebo z Tailscale.
 * Všechno ostatní smí jen na přesný seznam níže a jinak dostane 404 bez stopy po Hubu.
 */
import net from 'node:net';

const local = new net.BlockList();
local.addSubnet('127.0.0.0', 8, 'ipv4');
local.addAddress('::1', 'ipv6');
local.addSubnet('100.64.0.0', 10, 'ipv4'); // Tailscale
local.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6'); // Tailscale

/** Adresa tohoto PC nebo zařízení v Tailscale. */
export function isTrustedAddress(raw) {
  const ip = String(raw ?? '').trim().replace(/^::ffff:/i, '');
  const kind = net.isIP(ip);
  return kind === 4 ? local.check(ip, 'ipv4') : kind === 6 ? local.check(ip, 'ipv6') : false;
}

/** Jméno, pod kterým Hub otevírá majitel (zároveň ochrana proti DNS rebindingu). */
export function isTrustedHost(raw) {
  let host;
  try {
    if (!raw || /[\s/\\@?#,]/.test(raw)) return false;
    host = new URL(`http://${raw}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch { return false; }
  if (host === 'localhost') return true;
  if (net.isIP(host)) return isTrustedAddress(host);
  return /^[a-z0-9-]+\.tail[0-9a-f]+\.ts\.net$/.test(host) || host === (process.env.HUB_TAILSCALE_NAME || 'jirikuv-pocitac');
}

/** Hlavičky, které přidává jen cesta z internetu. Jejich pouhá přítomnost = veřejný požadavek. */
const TUNNEL_HEADER = /^(cf-|cdn-loop$|true-client-ip$|tailscale-funnel-|forwarded$|via$|x-real-ip$|x-original-|x-rewrite-|x-aurivon-public$)/;

/**
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {string | undefined} [remoteAddress] skutečná adresa spojení; undefined = neznáme (proxy.ts)
 */
export function isPrivateRequest(headers, remoteAddress) {
  for (const name of Object.keys(headers)) if (TUNNEL_HEADER.test(name.toLowerCase())) return false;
  if (remoteAddress !== undefined) {
    // Přímé spojení z tohoto PC nebo z Tailscale žádné x-forwarded-* nemá (doplní je až Next.js).
    if (!isTrustedAddress(remoteAddress) || Object.keys(headers).some(h => h.toLowerCase().startsWith('x-forwarded-'))) return false;
  }
  const one = v => (Array.isArray(v) ? v.join(',') : v);
  if (!isTrustedHost(one(headers.host))) return false;
  const fwdHost = one(headers['x-forwarded-host']);
  if (fwdHost !== undefined && !fwdHost.split(',').every(h => isTrustedHost(h.trim()))) return false;
  const fwdFor = one(headers['x-forwarded-for']);
  return fwdFor === undefined || fwdFor.split(',').every(isTrustedAddress);
}

const TOKEN = '[a-f0-9]{16,64}';
const FILES = new Set(['/favicon.ico', '/favicon-16.png', '/favicon-32.png', '/icon.png', '/apple-icon.png', '/apple-touch-icon.png', '/robots.txt']);
const READ = [
  new RegExp(`^/track/${TOKEN}$`),
  new RegExp(`^/api/track/${TOKEN}(?:/protocol|/photo/[1-9][0-9]{0,8})?$`),
  /^\/api\/media\/public\/(?:(?:cover|photo|photo-full|slide)\/)?[1-9]\d{0,11}$/,
];
const OFFER = new RegExp(`^/api/track/${TOKEN}/offer$`);
export const MAX_PUBLIC_BODY = 16 * 1024;

/**
 * Cesta, kam smí veřejný požadavek, nebo null. Porovnává se syrová adresa znak po znaku,
 * takže kódované znaky, //, ..;/ ani velká písmena neprojdou.
 * @param {(file: string) => boolean} [isTrackAsset] povolený soubor z /_next/static
 */
export function publicTarget(method, rawUrl, isTrackAsset = () => true) {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048) return null;
  const q = rawUrl.indexOf('?');
  const path = q < 0 ? rawUrl : rawUrl.slice(0, q);
  let params;
  try { params = new URLSearchParams(q < 0 ? '' : rawUrl.slice(q + 1)); } catch { return null; }
  const keep = names => {
    const out = new URLSearchParams();
    for (const n of names) { const v = params.get(n); if (v !== null) out.set(n, v); }
    const s = out.toString();
    return s ? `${path}?${s}` : path;
  };
  if (method === 'POST') return OFFER.test(path) ? path : null;
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (FILES.has(path)) return path;
  if (/^\/_next\/static\/(?:chunks|css|media)\/[\w~.-]+\.(?:js|css|woff2)$/.test(path) && !path.includes('..')) return isTrackAsset(path.slice('/_next/'.length)) ? path : null;
  if (READ[0].test(path)) return path;
  if (READ[1].test(path)) return keep(['lang', 'w']);
  if (READ[2].test(path)) return keep(['exp', 'sig']);
  return null;
}

/** Hlavičky, které smějí od veřejného klienta dál. Cookie, klíče ani vnitřní hlavičky Next.js mezi nimi nejsou. */
const PASS = new Set(['accept', 'accept-language', 'user-agent', 'range', 'if-none-match', 'if-modified-since', 'if-range',
  'content-type', 'content-length', 'origin', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'host', 'connection', 'cf-connecting-ip']);

/** @param {Record<string, unknown>} headers */
export function stripPublicHeaders(headers) {
  for (const name of Object.keys(headers)) if (!PASS.has(name.toLowerCase())) delete headers[name];
  headers['x-aurivon-public'] = '1';
}

/** Vnitřní hlavičky Next.js, které klient nikdy nemá posílat (obcházení proxy, přepis adresy). */
export const FORBIDDEN_HEADERS = ['x-middleware-subrequest', 'x-middleware-rewrite', 'x-middleware-next', 'x-middleware-override-headers',
  'x-middleware-request-cookie', 'x-original-url', 'x-rewrite-url', 'x-invoke-path', 'x-invoke-query', 'x-matched-path', 'x-nextjs-data', 'x-http-method-override', 'x-method-override'];

const NOT_FOUND = 'Not Found';
/** Stejná odpověď pro všechno zakázané. */
export function send404(res, head = false) {
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': NOT_FOUND.length, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', Connection: 'close',
  });
  res.end(head ? undefined : NOT_FOUND);
}

/** Tělo veřejného POSTu: jen s udanou a malou délkou (žádné chunked). */
export function publicBodyAllowed(method, headers) {
  if (headers['transfer-encoding'] !== undefined) return false;
  const raw = headers['content-length'];
  if (method !== 'POST') return raw === undefined || raw === '0';
  return typeof raw === 'string' && /^\d{1,6}$/.test(raw) && Number(raw) <= MAX_PUBLIC_BODY;
}

/**
 * Změna vyvolaná cizí stránkou (CSRF). SameSite nestačí: jiný port téhož počítače je „stejný web“.
 * Skripty na PC hlavičky Origin ani Sec-Fetch-Site neposílají.
 */
export function isCrossSiteWrite(method, headers) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return false;
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return true;
  const origin = headers.origin;
  if (origin === undefined) return false;
  try { return new URL(origin).host !== String(headers.host).toLowerCase(); } catch { return true; }
}
