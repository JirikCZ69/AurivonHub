import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getInstagramStatus } from '@/lib/instagram';

async function check<T>(fn: () => Promise<T>): Promise<{ ok: boolean; detail?: string }> {
  try {
    await fn();
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Skutečný stav služeb pro panel „Systém" (dřív tam bylo natvrdo „Online" a „eBay Keys OK"). */
export async function GET() {
  const bridgeUrl = process.env.PC_AGENT_BRIDGE_URL || 'http://127.0.0.1:8301';
  const [db, agent, instagram] = await Promise.all([
    check(() => prisma.$queryRawUnsafe('SELECT 1')),
    check(async () => {
      const res = await fetch(`${bridgeUrl}/health`, { signal: AbortSignal.timeout(2500), cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }),
    getInstagramStatus(),
  ]);

  return NextResponse.json({
    database: db,
    pcAgent: agent,
    gemini: { ok: Boolean(process.env.GEMINI_API_KEY), detail: process.env.GEMINI_API_KEY ? undefined : 'GEMINI_API_KEY chybí' },
    instagram: { ok: instagram.ready, detail: instagram.problems.join(' ') || undefined },
    ebay: { ok: false, detail: 'Napojení na eBay API zatím není implementováno (inzeráty se spravují ručně).' },
  });
}
