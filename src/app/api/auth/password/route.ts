import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import prisma from '@/lib/prisma';
import { setSetting } from '@/lib/settings';
import {
  SESSION_COOKIE, SESSIONS_VALID_FROM_KEY, createSessionToken, hashPassword, loginThrottle, registerLoginFailure,
  sessionCookieOptions, setSessionsValidFrom, validateNewPassword, verifyPassword, verifySessionToken,
} from '@/lib/auth';

/** Změna hesla přihlášeného administrátora (Nastavení). */
export async function POST(request: Request) {
  // /api/auth/* je v proxy veřejné, proto se session ověřuje přímo tady.
  const session = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const next = body?.newPassword;

  const admin = await prisma.uzivatel.findUnique({ where: { id: session.uid } });
  if (loginThrottle('zmena-hesla').blocked) {
    return NextResponse.json({ error: 'Příliš mnoho pokusů. Zkuste to znovu za 15 minut.' }, { status: 429 });
  }
  if (!admin || current.length > 200 || !verifyPassword(current, admin.heslo_hash)) {
    registerLoginFailure('zmena-hesla');
    return NextResponse.json({ error: 'Současné heslo není správné.' }, { status: 400 });
  }
  const invalid = validateNewPassword(next);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  await prisma.uzivatel.update({ where: { id: admin.id }, data: { heslo_hash: hashPassword(next) } });
  // Ostatní zařízení se odhlásí; tohle dostane novou cookie.
  const validFrom = Math.floor(Date.now() / 1000);
  await setSetting(SESSIONS_VALID_FROM_KEY, String(validFrom));
  setSessionsValidFrom(validFrom);
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, createSessionToken(admin.id), sessionCookieOptions(request));
  return res;
}
