import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import prisma from '@/lib/prisma';
import { SESSION_COOKIE, hashPassword, validateNewPassword, verifyPassword, verifySessionToken } from '@/lib/auth';

/** Změna hesla přihlášeného administrátora (Nastavení). */
export async function POST(request: Request) {
  // /api/auth/* je v proxy veřejné, proto se session ověřuje přímo tady.
  const session = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const next = body?.newPassword;

  const admin = await prisma.uzivatel.findUnique({ where: { id: session.uid } });
  if (!admin || !verifyPassword(current, admin.heslo_hash)) {
    return NextResponse.json({ error: 'Současné heslo není správné.' }, { status: 400 });
  }
  const invalid = validateNewPassword(next);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  await prisma.uzivatel.update({ where: { id: admin.id }, data: { heslo_hash: hashPassword(next) } });
  return NextResponse.json({ success: true });
}
