/**
 * Přihlášení do Aurivon Hubu (jeden administrátor = hodinář).
 *
 * - Heslo: scrypt s náhodnou solí, uložené v Uzivatel.heslo_hash ve tvaru scrypt$<salt>$<hash>.
 * - Session: bezstavová cookie podepsaná HMAC-SHA256 klíčem AUTH_SECRET (.env.local).
 *   Platnost 30 dní; po přihlášení na iPhonu u ponku se hodinář nemusí znovu přihlašovat.
 * - Skripty na PC (studio_recorder.py, vibrograf) se prokazují hlavičkou x-aurivon-agent-key.
 */
import crypto from 'crypto';

export const SESSION_COOKIE = 'aurivon_session';
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
export const AGENT_KEY_HEADER = 'x-aurivon-agent-key';

function secret(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error('AUTH_SECRET chybí nebo je příliš krátký (.env.local)');
  return Buffer.from(s, 'utf8');
}

export function isAuthConfigured(): boolean {
  return Boolean(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32);
}

const b64url = (buf: Buffer) => buf.toString('base64url');

function sign(payload: string): string {
  return b64url(crypto.createHmac('sha256', secret()).update(payload).digest());
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function createSessionToken(userId: number): string {
  const payload = b64url(Buffer.from(JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_S })));
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null): { uid: number } | null {
  if (!token || !isAuthConfigured()) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.uid !== 'number' || typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null;
    return { uid: data.uid };
  } catch {
    return null;
  }
}

/**
 * Ověření přímo v route handleru — pro upload routy, které jsou záměrně mimo proxy
 * (proxy by tělo nad 10 MB tiše ořízla, viz proxyClientMaxBodySize).
 */
export function isRequestAuthorized(request: Request): boolean {
  const cookieHeader = request.headers.get('cookie') || '';
  const token = cookieHeader.split(/;\s*/).find(c => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  return Boolean(verifySessionToken(token ? decodeURIComponent(token) : null)) || verifyAgentKey(request.headers.get(AGENT_KEY_HEADER));
}

export function verifyAgentKey(value: string | null | undefined): boolean {
  const key = process.env.HUB_AGENT_KEY;
  return Boolean(key && value && safeEqual(value, key));
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
  return `scrypt$${b64url(salt)}$${b64url(hash)}`;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored?.startsWith('scrypt$')) return false;
  const [, saltB64, hashB64] = stored.split('$');
  if (!saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64url');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64url'), expected.length, SCRYPT_PARAMS);
  return crypto.timingSafeEqual(actual, expected);
}

/** Heslo ještě nebylo nastaveno (výchozí záznam v DB má heslo_hash = "placeholder"). */
export const isPasswordSet = (stored: string | null | undefined) => Boolean(stored?.startsWith('scrypt$'));

export function validateNewPassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 10) return 'Heslo musí mít alespoň 10 znaků.';
  if (password.length > 200) return 'Heslo je příliš dlouhé.';
  return null;
}

export function sessionCookieOptions(request: Request) {
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  return { httpOnly: true, sameSite: 'lax' as const, secure, path: '/', maxAge: SESSION_MAX_AGE_S };
}

/** Jednoduchý limit pokusů o přihlášení (v paměti procesu). */
const attempts = new Map<string, { count: number; until: number }>();
export function loginThrottle(key: string): { blocked: boolean; retryAfterS: number } {
  const now = Date.now();
  const rec = attempts.get(key);
  if (rec && rec.until > now && rec.count >= 5) return { blocked: true, retryAfterS: Math.ceil((rec.until - now) / 1000) };
  return { blocked: false, retryAfterS: 0 };
}
export function registerLoginFailure(key: string) {
  const now = Date.now();
  const rec = attempts.get(key);
  const fresh = !rec || rec.until < now;
  attempts.set(key, { count: fresh ? 1 : rec!.count + 1, until: fresh ? now + 15 * 60_000 : rec!.until });
}
export function clearLoginFailures(key: string) {
  attempts.delete(key);
}
