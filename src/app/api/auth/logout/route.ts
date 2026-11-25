import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { setSetting } from '@/lib/settings';
import { REVOKED_SESSIONS_KEY, SESSION_COOKIE, revokeSession, sessionCookieOptions, verifySessionToken } from '@/lib/auth';

export async function POST(request: Request) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token && verifySessionToken(token)) {
    const list = revokeSession(token);
    await setSetting(REVOKED_SESSIONS_KEY, list).catch(err => console.error('[AUTH] Odhlášení se neuložilo do databáze:', err));
  }
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, '', { ...sessionCookieOptions(request), maxAge: 0 });
  return res;
}
