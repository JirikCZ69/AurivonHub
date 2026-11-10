import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getInstagramStatus } from '@/lib/instagram';

/** Stav + nastavení napojení Instagramu. Token se nikdy nevrací zpět, jen jeho poslední 4 znaky. */
export async function GET() {
  const cfg = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
  return NextResponse.json({
    status: await getInstagramStatus(),
    accountId: cfg?.account_id ?? '',
    tokenHint: cfg?.access_token ? `…${cfg.access_token.slice(-4)}` : null,
    tokenExpiresAt: cfg?.token_expires_at?.toISOString() ?? null,
    dailyLimit: cfg?.safe_daily_limit ?? 1,
  });
}

/**
 * PUT { accountId?, accessToken?, tokenExpiresAt?, dailyLimit? }
 * Prázdný accessToken = beze změny (token se v UI nezobrazuje, takže pole bývá prázdné).
 */
export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

  const data: Record<string, unknown> = {};
  if (typeof body.accountId === 'string') {
    const id = body.accountId.trim();
    if (id && !/^\d{5,30}$/.test(id)) return NextResponse.json({ error: 'Account ID musí být číslo z Meta Business Suite' }, { status: 400 });
    data.account_id = id || null;
  }
  if (typeof body.accessToken === 'string' && body.accessToken.trim()) {
    const token = body.accessToken.trim();
    if (token.length < 50 || /\s/.test(token)) return NextResponse.json({ error: 'Token nevypadá jako platný Meta access token' }, { status: 400 });
    data.access_token = token;
  }
  if (body.tokenExpiresAt !== undefined) {
    if (body.tokenExpiresAt === null || body.tokenExpiresAt === '') data.token_expires_at = null;
    else {
      const d = new Date(body.tokenExpiresAt);
      if (isNaN(d.getTime())) return NextResponse.json({ error: 'Neplatné datum expirace tokenu' }, { status: 400 });
      data.token_expires_at = d;
    }
  }
  if (body.dailyLimit !== undefined) {
    const n = Number(body.dailyLimit);
    if (!Number.isInteger(n) || n < 1 || n > 10) return NextResponse.json({ error: 'Denní limit musí být 1–10' }, { status: 400 });
    data.safe_daily_limit = n;
  }

  await prisma.socialIntegrationConfig.upsert({
    where: { platform: 'instagram' },
    update: data,
    create: { platform: 'instagram', safe_daily_limit: 1, ...data },
  });
  return NextResponse.json({ success: true, status: await getInstagramStatus() });
}
