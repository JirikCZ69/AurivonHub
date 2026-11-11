import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { connectInstagramToken, getInstagramStatus, InstagramApiError } from '@/lib/instagram';

/** Stav napojení Instagramu. Token se nikdy nevrací, jen jeho poslední 4 znaky. */
export async function GET() {
  const cfg = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
  return NextResponse.json({
    status: await getInstagramStatus(),
    tokenHint: cfg?.access_token ? `…${cfg.access_token.slice(-4)}` : null,
    dailyLimit: cfg?.safe_daily_limit ?? 3,
  });
}

/**
 * PUT { accessToken?, accountId?, dailyLimit? } — accountId jen u tokenů „EAA…“ (Unified login)
 * Nový token se nejdřív ověří u Instagramu (/me) — neplatný se vůbec neuloží.
 */
export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

  let connected: Awaited<ReturnType<typeof connectInstagramToken>> | null = null;
  if (typeof body.accessToken === 'string' && body.accessToken.trim()) {
    const token = body.accessToken.trim();
    if (token.length < 50 || /\s/.test(token)) {
      return NextResponse.json({ error: 'Token nevypadá jako Instagram access token (je příliš krátký nebo obsahuje mezery).' }, { status: 400 });
    }
    try {
      const accountId = typeof body.accountId === 'string' ? body.accountId : undefined;
      connected = await connectInstagramToken(token, accountId);
    } catch (err) {
      const message = err instanceof InstagramApiError || err instanceof Error ? err.message : String(err);
      return NextResponse.json({ error: `Instagram token odmítl: ${message}` }, { status: 422 });
    }
  }

  if (body.dailyLimit !== undefined) {
    const n = Number(body.dailyLimit);
    if (!Number.isInteger(n) || n < 1 || n > 10) return NextResponse.json({ error: 'Denní limit musí být 1–10' }, { status: 400 });
    await prisma.socialIntegrationConfig.upsert({
      where: { platform: 'instagram' },
      update: { safe_daily_limit: n },
      create: { platform: 'instagram', safe_daily_limit: n },
    });
  }

  return NextResponse.json({ success: true, connected, status: await getInstagramStatus() });
}

/** DELETE — odpojí Instagram (smaže token a ID účtu). */
export async function DELETE() {
  await prisma.socialIntegrationConfig.updateMany({
    where: { platform: 'instagram' },
    data: { access_token: null, token_expires_at: null, account_id: null, metadata_json: null },
  });
  return NextResponse.json({ success: true, status: await getInstagramStatus() });
}

