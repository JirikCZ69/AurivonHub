/**
 * Graf Instagramu na přehledu — denní statistiky účtu (síť je mock, cache v Nastaveni).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';
import { dayOf, getAccountTrend } from '@/lib/igAccount';

const graph = vi.fn();
vi.mock('@/lib/instagram', async orig => ({
  ...(await orig<typeof import('@/lib/instagram')>()),
  getInstagramConfig: vi.fn(async () => ({ access_token: 'EAAtest', account_id: '178' })),
  graph: (...a: unknown[]) => graph(...a),
}));

const end = (daysAgo: number) => new Date(Date.UTC(2026, 11, 13 - daysAgo, 8)).toISOString().replace('.000Z', '+0000');

beforeEach(async () => {
  graph.mockReset();
  await prisma.nastaveni.deleteMany({ where: { klic: 'ig_ucet_trend' } });
});

describe('igAccount', () => {
  it('end_time Mety patří ke dni před ním', () => {
    expect(dayOf('2026-12-13T08:00:00+0000')).toBe('2026-12-12');
    expect(dayOf('2026-12-01T08:00:00+0000')).toBe('2026-11-30');
  });

  it('7 dní zhlédnutí + dosah + sledující; pak z cache bez dalšího dotazu', async () => {
    graph.mockImplementation(async (_m: string, path: string, p: Record<string, string>) => {
      if (path === '178') return { followers_count: 68 };
      if (p.metric === 'reach') return { data: [{ name: 'reach', values: Array.from({ length: 9 }, (_, i) => ({ value: i, end_time: end(8 - i) })) }] };
      return { data: [{ name: 'views', total_value: { value: Number(p.until) % 100 } }] };
    });
    const t = await getAccountTrend(true);
    expect(t.error).toBeNull();
    expect(t.followers).toBe(68);
    expect(t.days).toHaveLength(7);
    expect(t.days.at(-1)!.date).toBe('2026-12-12');
    expect(t.days.every(d => typeof d.views === 'number')).toBe(true);
    const calls = graph.mock.calls.length;
    await getAccountTrend();
    expect(graph.mock.calls.length).toBe(calls);
  });

  it('výpadek Mety vrátí poslední dobrá data s chybou, nevyhodí', async () => {
    graph.mockImplementation(async (_m: string, path: string, p: Record<string, string>) => {
      if (path === '178') return { followers_count: 5 };
      if (p.metric === 'reach') return { data: [{ name: 'reach', values: [{ value: 3, end_time: end(0) }] }] };
      return { data: [{ name: 'views', total_value: { value: 11 } }] };
    });
    await getAccountTrend(true);
    graph.mockImplementation(async () => { throw new Error('Meta nedostupná'); });
    const t = await getAccountTrend(true);
    expect(t.error).toBe('Meta nedostupná');
    expect(t.days).toEqual([{ date: '2026-12-12', views: 11, reach: 3 }]);
  });
});
