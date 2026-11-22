import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getInstagramStatus } from '@/lib/instagram';
import { getEbayStatus } from '@/lib/ebay';

async function check<T>(fn: () => Promise<T>): Promise<{ ok: boolean; detail?: string }> {
  try {
    await fn();
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Skutečný stav služeb pro panel „Systém" v TopNav. */
export async function GET() {
  const bridgeUrl = process.env.PC_AGENT_BRIDGE_URL || 'http://127.0.0.1:8301';
  const [db, agent, instagram, ebay] = await Promise.all([
    check(() => prisma.$queryRawUnsafe('SELECT 1')),
    check(async () => {
      const res = await fetch(`${bridgeUrl}/health`, { signal: AbortSignal.timeout(2500), cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }),
    getInstagramStatus(),
    getEbayStatus().catch(err => ({ ready: false, problems: [err instanceof Error ? err.message : String(err)] })),
  ]);

  return NextResponse.json({
    database: db,
    pcAgent: agent,
    gemini: { ok: Boolean(process.env.GEMINI_API_KEY), detail: process.env.GEMINI_API_KEY ? undefined : 'GEMINI_API_KEY chybí' },
    instagram: { ok: instagram.ready, detail: instagram.problems.join(' ') || undefined },
    ebay: { ok: ebay.ready, detail: ebay.problems.join(' ') || undefined },
  });
}
