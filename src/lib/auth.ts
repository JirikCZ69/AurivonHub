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
  const payload = b64url(Buffer.from(JSON.stringify({ uid: userId, jti: crypto.randomBytes(8).toString('hex'), exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_S })));
  return `${payload}.${sign(payload)}`;
}

/**
 * Okamžik (s), od kterého platí přihlášení: po změně hesla přestanou platit všechna starší.
 * Drží se v paměti procesu (čte ho proxy), v DB je v Nastaveni a načte se při startu (instrumentation.ts).
 */
export const SESSIONS_VALID_FROM_KEY = 'prihlaseni_platne_od';
const sessionState = globalThis as unknown as { __aurivonSessionsValidFrom?: number; __aurivonRevoked?: Map<string, number> };

/** Odhlášená přihlášení (otisk → konec platnosti). Odhlášením cookie přestane platit i tomu, kdo si ji okopíroval. */
export const REVOKED_SESSIONS_KEY = 'prihlaseni_zrusena';
const revoked = () => (sessionState.__aurivonRevoked ??= new Map<string, number>());
const fingerprint = (token: string) => crypto.createHash('sha256').update(token).digest('base64url').slice(0, 32);
export function loadRevokedSessions(json: string) {
  try {
    const now = Date.now() / 1000;
    for (const [k, exp] of Object.entries(JSON.parse(json || '{}') as Record<string, number>)) if (exp > now) revoked().set(k, exp);
  } catch { /* poškozený záznam: nic se neodvolá navíc */ }
}
/** Zneplatní jedno přihlášení; vrací seznam k uložení do DB. */
export function revokeSession(token: string): string {
  const now = Date.now() / 1000;
  revoked().set(fingerprint(token), Math.floor(now + SESSION_MAX_AGE_S));
  for (const [k, exp] of revoked()) if (exp < now) revoked().delete(k);
  while (revoked().size > 500) revoked().delete(revoked().keys().next().value as string);
  return JSON.stringify(Object.fromEntries(revoked()));
}

export function setSessionsValidFrom(seconds: number) {
  sessionState.__aurivonSessionsValidFrom = Number.isFinite(seconds) ? seconds : 0;
}

export function verifySessionToken(token: string | undefined | null): { uid: number } | null {
  if (!token || !isAuthConfigured()) return null;
  const [payload, sig, rest] = token.split('.');
  if (rest !== undefined || !payload || !sig || !safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (revoked().has(fingerprint(`${payload}.${sig}`))) return null;
    if (typeof data.uid !== 'number' || typeof data.exp !== 'number' || data.exp < Date.now() / 1000) return null;
    if (data.exp - SESSION_MAX_AGE_S < (sessionState.__aurivonSessionsValidFrom ?? 0)) return null;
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
  let decoded: string | null = null;
  try { decoded = token ? decodeURIComponent(token) : null; } catch { decoded = null; /* poškozená cookie = nepřihlášeno */ }
  return Boolean(verifySessionToken(decoded)) || verifyAgentKey(request.headers.get(AGENT_KEY_HEADER));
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

/**
 * Limit pokusů o přihlášení (v paměti procesu): 5 chyb z jedné adresy a pojistka 50 chyb celkem za 15 minut,
 * aby nepomohlo střídat adresy.
 */
const MAX_PER_KEY = 5;
const MAX_TOTAL = 50;
// Pokusy z internetu (klíč „cf:“) nesmí zablokovat majitele v dílně nebo přes Tailscale.
const totalKey = (key: string) => (key.startsWith('cf:') ? '*cf' : '*lan');
const attempts = new Map<string, { count: number; until: number }>();
export function loginThrottle(key: string): { blocked: boolean; retryAfterS: number } {
  const now = Date.now();
  for (const [k, max] of [[key, MAX_PER_KEY], [totalKey(key), MAX_TOTAL]] as const) {
    const rec = attempts.get(k);
    if (rec && rec.until > now && rec.count >= max) return { blocked: true, retryAfterS: Math.ceil((rec.until - now) / 1000) };
  }
  return { blocked: false, retryAfterS: 0 };
}
export function registerLoginFailure(key: string) {
  const now = Date.now();
  for (const [k, rec] of attempts) if (rec.until < now) attempts.delete(k);
  for (const k of [key, totalKey(key)]) {
    const rec = attempts.get(k);
    attempts.set(k, { count: (rec?.count ?? 0) + 1, until: rec?.until ?? now + 15 * 60_000 });
  }
}
export function clearLoginFailures(key: string) {
  attempts.delete(key);
}
