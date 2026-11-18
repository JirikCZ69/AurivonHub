/**
 * Fáze 5 — statistiky publikovaných příspěvků z Instagramu (GET /{ig-media-id}/insights).
 *
 * Metriky podle dokumentace Meta (Instagram API s přihlášením přes Instagram, 2026-11):
 *  - REELS: views, reach, likes, comments, saved, shares, total_interactions,
 *           ig_reels_avg_watch_time (ms), reels_skip_rate (% odchodů v prvních 3 s — „ve vývoji")
 *  - FEED (carousel = jeden FEED příspěvek; jednotlivé fotky alba statistiky nemají):
 *           views, reach, likes, comments, saved, shares, total_interactions, profile_visits, follows
 * Data mají zpoždění až 48 h. Snímky se ukládají po 24 h, 3 dnech a 7 dnech od publikace
 * (+ ruční „aktualizovat teď"). Neznámou / nepodporovanou metriku Hub přeskočí, ostatní uloží.
 * Dílna na tom nezávisí — chyba se jen zapíše k příspěvku.
 */
import prisma from '@/lib/prisma';
import { getInstagramConfig, graph, InstagramApiError } from '@/lib/instagram';

export const MILESTONES = [
  { key: '24h', hours: 24, label: 'po 24 h' },
  { key: '3d', hours: 72, label: 'po 3 dnech' },
  { key: '7d', hours: 168, label: 'po 7 dnech' },
] as const;

const REEL_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'ig_reels_avg_watch_time', 'reels_skip_rate'];
const FEED_METRICS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'profile_visits', 'follows'];

const RETRY_AFTER_ERROR_MS = 60 * 60_000;   // po chybě to plánovač zkusí znovu nejdřív za hodinu
const MANUAL_MIN_GAP_MS = 5 * 60_000;       // ruční aktualizace nejvýš jednou za 5 minut

export interface InsightSnapshot { key: string; at: string; age_h: number; values: Record<string, number> }
export interface AssetMetrics {
  snapshots: InsightSnapshot[];   // 24h / 3d / 7d
  now?: InsightSnapshot | null;   // poslední ruční aktualizace
  skipped?: string[];             // metriky, které Instagram u příspěvku nevrátil
  error?: string | null;
  error_at?: string | null;
}

export function parseMetrics(json: string | null | undefined): AssetMetrics {
  try {
    const v = json ? JSON.parse(json) : null;
    if (v && Array.isArray(v.snapshots)) return v as AssetMetrics;
  } catch { /* poškozené → prázdné */ }
  return { snapshots: [] };
}

type InsightRow = { name?: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } };

function readRows(data: { data?: InsightRow[] }): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of data.data ?? []) {
    const raw = row.total_value?.value ?? row.values?.[0]?.value;
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (row.name && Number.isFinite(n)) out[row.name] = n;
  }
  return out;
}

/** Všechny metriky naráz; když Meta jednu odmítne, zkusí je po jedné a nepodporované přeskočí. */
async function fetchInsights(mediaId: string, metrics: string[], token: string) {
  try {
    const values = readRows(await graph('GET', `${mediaId}/insights`, { metric: metrics.join(',') }, token));
    return { values, skipped: metrics.filter(m => !(m in values)) };
  } catch (err) {
    // Oprávnění / token / neexistující příspěvek → stejná chyba u každé metriky, nemá smysl zkoušet po jedné.
    if (err instanceof InstagramApiError && err.code !== undefined && Number(err.code) !== 100) throw err;
    const values: Record<string, number> = {};
    const skipped: string[] = [];
    let firstError: unknown = null;
    for (const m of metrics) {
      try { Object.assign(values, readRows(await graph('GET', `${mediaId}/insights`, { metric: m }, token))); }
      catch (e) { skipped.push(m); firstError ??= e; }
    }
    if (!Object.keys(values).length) throw firstError ?? err;
    return { values, skipped };
  }
}

function explain(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/permission|scope|instagram_business_manage_insights|#10\b|\(#200\)/i.test(msg)) {
    return `Token nemá oprávnění ke statistikám (instagram_business_manage_insights) — v Meta aplikaci ho přidejte a token vložte znovu v Nastavení. (${msg})`;
  }
  return msg;
}

/** Stáhne statistiky jednoho příspěvku a uloží je jako snímek `key` (nebo jako „teď"). */
async function snapshot(assetId: number, key: string | 'now'): Promise<AssetMetrics> {
  const asset = await prisma.marketingAsset.findUnique({
    where: { id: assetId }, select: { id: true, typ: true, stav: true, ig_post_id: true, publikovano_kdy: true, metriky_json: true },
  });
  if (!asset?.ig_post_id || asset.stav !== 'PUBLISHED') throw new Error('Příspěvek ještě není publikovaný na Instagramu.');
  const cfg = await getInstagramConfig();
  if (!cfg?.access_token) throw new Error('Instagram není připojený.');

  const m = parseMetrics(asset.metriky_json);
  const now = new Date();
  try {
    const { values, skipped } = await fetchInsights(asset.ig_post_id, asset.typ === 'REEL' ? REEL_METRICS : FEED_METRICS, cfg.access_token);
    const age_h = asset.publikovano_kdy ? Math.round(((now.getTime() - asset.publikovano_kdy.getTime()) / 3_600_000) * 10) / 10 : 0;
    const snap: InsightSnapshot = { key, at: now.toISOString(), age_h, values };
    if (key === 'now') m.now = snap;
    else m.snapshots = [...m.snapshots.filter(s => s.key !== key), snap];
    m.skipped = skipped;
    m.error = null;
    m.error_at = null;
  } catch (err) {
    m.error = explain(err);
    m.error_at = now.toISOString();
  }
  await prisma.marketingAsset.update({ where: { id: assetId }, data: { metriky_json: JSON.stringify(m) } });
  return m;
}

/** Plánovač: jeden splatný snímek za tick (24 h / 3 dny / 7 dní). Zmeškaný snímek (PC vypnuté) dožene později. */
export async function collectDueInsights(): Promise<void> {
  const published = await prisma.marketingAsset.findMany({
    where: { stav: 'PUBLISHED', ig_post_id: { not: null }, publikovano_kdy: { not: null } },
    select: { id: true, publikovano_kdy: true, metriky_json: true },
    orderBy: { publikovano_kdy: 'asc' },
  });
  const now = Date.now();
  for (const a of published) {
    const m = parseMetrics(a.metriky_json);
    if (m.error_at && now - Date.parse(m.error_at) < RETRY_AFTER_ERROR_MS) continue;
    const due = MILESTONES.find(ms => now >= a.publikovano_kdy!.getTime() + ms.hours * 3_600_000 && !m.snapshots.some(s => s.key === ms.key));
    if (!due) continue;
    // Starší zmeškané milníky už nedoženeme přesně — vezme se nejpozdější splatný (např. PC bylo 4 dny vypnuté → „3d").
    const latestDue = [...MILESTONES].reverse().find(ms => now >= a.publikovano_kdy!.getTime() + ms.hours * 3_600_000)!;
    const key = latestDue.key !== due.key && !m.snapshots.some(s => s.key === latestDue.key) ? latestDue.key : due.key;
    const res = await snapshot(a.id, key);
    if (res.error) console.warn(`[INSIGHTS] #${a.id} ${key}: ${res.error}`);
    else console.log(`[INSIGHTS] #${a.id} statistiky ${key} uloženy`);
    return; // jeden dotaz na Metu za tick
  }
}

/** Ruční „aktualizovat teď" z karty příspěvku. */
export async function refreshInsightsNow(assetId: number): Promise<AssetMetrics> {
  const a = await prisma.marketingAsset.findUnique({ where: { id: assetId }, select: { metriky_json: true } });
  const m = parseMetrics(a?.metriky_json);
  const last = m.now?.at ?? m.error_at;
  if (last && Date.now() - Date.parse(last) < MANUAL_MIN_GAP_MS) return m;
  return snapshot(assetId, 'now');
}
