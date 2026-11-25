import { NextResponse } from 'next/server';
import crypto from 'crypto';
import prisma from '@/lib/prisma';
import { clientLimitKey } from '@/lib/clientIp';
import {
  SESSION_COOKIE, clearLoginFailures, createSessionToken, hashPassword, isAuthConfigured, isPasswordSet,
  loginThrottle, registerLoginFailure, sessionCookieOptions, validateNewPassword, verifyPassword,
} from '@/lib/auth';

async function getAdmin() {
  return prisma.uzivatel.findFirst({ where: { role: 'admin' }, orderBy: { id: 'asc' } });
}

/** Stav pro přihlašovací stránku: je potřeba nejdřív nastavit heslo? */
export async function GET() {
  const admin = await getAdmin();
  return NextResponse.json({
    configured: isAuthConfigured(),
    setupRequired: !admin || !isPasswordSet(admin.heslo_hash),
  });
}

export async function POST(request: Request) {
  if (!isAuthConfigured()) {
    return NextResponse.json({ error: 'Server nemá nastavený AUTH_SECRET (.env.local).' }, { status: 500 });
  }

  // Veřejné požadavky sem vůbec neprojdou (hub-server, proxy); hlavičky s adresou se proto k rozlišení nepoužívají.
  const throttleKey = `lan:${clientLimitKey(request)}`;
  if (Number(request.headers.get('content-length')) > 4096) return NextResponse.json({ error: 'Neplatný požadavek' }, { status: 413 });
  const body = await request.json().catch(() => null);
  const password = typeof body?.password === 'string' && body.password.length <= 200 ? body.password : '';
  let admin = await getAdmin();

  // Kontrola limitu až těsně před ověřením a bez čekání mezi nimi: sto souběžných pokusů limit neobejde.
  const throttle = loginThrottle(throttleKey);
  if (throttle.blocked) {
    return NextResponse.json({ error: `Příliš mnoho pokusů. Zkuste to znovu za ${Math.ceil(throttle.retryAfterS / 60)} min.` }, { status: 429 });
  }

  // První spuštění: nastavení hesla jednorázovým kódem z .env.local (HUB_SETUP_CODE).
  if (!admin || !isPasswordSet(admin.heslo_hash)) {
    const setupCode = process.env.HUB_SETUP_CODE?.trim().toUpperCase();
    const provided = typeof body?.setupCode === 'string' ? body.setupCode.trim().toUpperCase() : '';
    const a = Buffer.from(provided);
    const b = Buffer.from(setupCode ?? '');
    const codeOk = b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!codeOk) {
      registerLoginFailure(throttleKey);
      return NextResponse.json({ error: 'Neplatný instalační kód.' }, { status: 401 });
    }
    const invalid = validateNewPassword(password);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    const heslo_hash = hashPassword(password);
    admin = admin
      ? await prisma.uzivatel.update({ where: { id: admin.id }, data: { heslo_hash } })
      : await prisma.uzivatel.create({ data: { email: 'admin@aurivon.local', heslo_hash, role: 'admin' } });
  } else if (!password || !verifyPassword(password, admin.heslo_hash)) {
    registerLoginFailure(throttleKey);
    return NextResponse.json({ error: 'Nesprávné heslo.' }, { status: 401 });
  }

  clearLoginFailures(throttleKey);
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, createSessionToken(admin.id), sessionCookieOptions(request));
  return res;
}
