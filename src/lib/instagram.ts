/**
 * Instagram (Meta Graph API) — publikace Reels a Carouselů podle PRD §6.
 *
 * Předpoklady (Nastavení → Instagram):
 *  - Instagram Business account ID + long-lived access token (SocialIntegrationConfig, platform=instagram),
 *  - PUBLIC_MEDIA_BASE_URL v .env.local: veřejná HTTPS adresa Hubu (např. Tailscale Funnel / Cloudflare Tunnel),
 *    ze které si Meta stáhne video. Video se vydává přes podepsaný, časově omezený odkaz.
 *
 * Bez splnění předpokladů se nic „nepublikuje naoko" — funkce vrátí přesný důvod.
 */
import crypto from 'crypto';
import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';

const execFileAsync = promisify(execFile);
const GRAPH = 'https://graph.facebook.com/v19.0';
const MEDIA_LINK_TTL_S = 2 * 60 * 60;

export interface InstagramStatus {
  ready: boolean;
  problems: string[];
  accountId: string | null;
  tokenExpiresAt: string | null;
  daysRemaining: number | null;
  publicBaseUrl: string | null;
  dailyLimit: number;
  publishedToday: number;
}

export async function getInstagramConfig() {
  return prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
}

export async function getInstagramStatus(): Promise<InstagramStatus> {
  const cfg = await getInstagramConfig();
  const problems: string[] = [];
  const publicBaseUrl = process.env.PUBLIC_MEDIA_BASE_URL?.replace(/\/$/, '') || null;

  if (!cfg?.access_token) problems.push('Chybí přístupový token Instagramu.');
  if (!cfg?.account_id) problems.push('Chybí Instagram Business Account ID.');
  let daysRemaining: number | null = null;
  if (cfg?.token_expires_at) {
    daysRemaining = Math.floor((cfg.token_expires_at.getTime() - Date.now()) / 86_400_000);
    if (daysRemaining < 0) problems.push(`Token vypršel ${cfg.token_expires_at.toLocaleDateString('cs-CZ')}.`);
  }
  if (!publicBaseUrl) problems.push('Chybí PUBLIC_MEDIA_BASE_URL (veřejná HTTPS adresa, ze které si Meta stáhne video).');
  else if (!publicBaseUrl.startsWith('https://')) problems.push('PUBLIC_MEDIA_BASE_URL musí začínat https://');

  const sameDay = cfg?.last_reset_date && cfg.last_reset_date.toDateString() === new Date().toDateString();
  return {
    ready: problems.length === 0,
    problems,
    accountId: cfg?.account_id ?? null,
    tokenExpiresAt: cfg?.token_expires_at?.toISOString() ?? null,
    daysRemaining,
    publicBaseUrl,
    dailyLimit: cfg?.safe_daily_limit ?? 1,
    publishedToday: sameDay ? cfg?.published_today ?? 0 : 0,
  };
}

/* ---------- Podepsané veřejné odkazy na média (pro stažení Metou) ---------- */

function mediaSig(assetId: number, exp: number): string {
  const secret = process.env.AUTH_SECRET || '';
  return crypto.createHmac('sha256', secret).update(`media:${assetId}:${exp}`).digest('base64url');
}

export function signedMediaUrl(assetId: number): string {
  const base = process.env.PUBLIC_MEDIA_BASE_URL!.replace(/\/$/, '');
  const exp = Math.floor(Date.now() / 1000) + MEDIA_LINK_TTL_S;
  return `${base}/api/media/public/${assetId}?exp=${exp}&sig=${mediaSig(assetId, exp)}`;
}

export function verifyMediaSignature(assetId: number, exp: number, sig: string): boolean {
  if (!process.env.AUTH_SECRET || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = Buffer.from(mediaSig(assetId, exp));
  const given = Buffer.from(sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/* ---------- Pre-flight FFprobe (PRD §6.2) ---------- */

export async function preflightReel(videoPath: string): Promise<string[]> {
  const problems: string[] = [];
  if (!fs.existsSync(videoPath)) return [`Video neexistuje: ${videoPath}`];
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', videoPath,
    ], { timeout: 30_000 });
    const probe = JSON.parse(stdout);
    const v = probe.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
    const a = probe.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
    if (!v) problems.push('Soubor neobsahuje video stopu.');
    else {
      if (v.width !== 1080 || v.height !== 1920) problems.push(`Rozlišení ${v.width}×${v.height} (vyžadováno 1080×1920).`);
      const [n, d] = String(v.r_frame_rate || '0/1').split('/').map(Number);
      const fps = d ? n / d : 0;
      if (![30, 60].some(f => Math.abs(fps - f) < 0.05)) problems.push(`Snímková frekvence ${fps.toFixed(2)} fps (vyžadováno CFR 30 nebo 60).`);
    }
    if (!a) problems.push('Chybí zvuková stopa (AAC).');
    else if (a.codec_name !== 'aac') problems.push(`Zvukový kodek ${a.codec_name} (vyžadováno AAC).`);
    const duration = Number(probe.format?.duration);
    if (duration && (duration < 3 || duration > 900)) problems.push(`Délka ${duration.toFixed(1)} s je mimo rozsah Reels (3–900 s).`);
  } catch (err) {
    problems.push(`FFprobe selhal: ${err instanceof Error ? err.message : String(err)}`);
  }
  return problems;
}

/* ---------- Graph API ---------- */

async function graph(method: 'GET' | 'POST', path: string, params: Record<string, string>, token: string) {
  const url = new URL(`${GRAPH}/${path}`);
  const body = new URLSearchParams({ ...params, access_token: token });
  const res = method === 'GET'
    ? await fetch(`${url}?${body}`, { signal: AbortSignal.timeout(30_000) })
    : await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(60_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(`Meta API ${res.status}: ${data.error?.message || 'neznámá chyba'}`);
  }
  return data;
}

async function waitForContainer(containerId: string, token: string, timeoutMs = 180_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { status_code, status } = await graph('GET', containerId, { fields: 'status_code,status' }, token);
    if (status_code === 'FINISHED') return;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error(`Meta zpracování selhalo: ${status || status_code}`);
    await new Promise(r => setTimeout(r, 3000));
  }
  throw new Error('Meta video stále zpracovává (timeout). Zkuste publikaci znovu — kontejner se použije opakovaně.');
}

export class PublishBlockedError extends Error {
  constructor(message: string, public readonly status = 412) { super(message); }
}

/**
 * Publikuje podklad. Idempotentní: zámek ve stavu PUBLISHING a znovupoužití uloženého
 * Meta kontejneru (meta_media_id) brání dvojí publikaci při výpadku sítě (PRD §8.2).
 */
export async function publishAsset(assetId: number, caption?: string): Promise<{ permalink: string | null; igPostId: string }> {
  const status = await getInstagramStatus();
  if (!status.ready) throw new PublishBlockedError(`Instagram není připraven: ${status.problems.join(' ')}`);
  if (status.publishedToday >= status.dailyLimit) {
    throw new PublishBlockedError(`Dosažen denní limit publikací (${status.dailyLimit}/den) — ochrana proti shadowbanu.`, 429);
  }
  const cfg = (await getInstagramConfig())!;
  const token = cfg.access_token!;
  const igUser = cfg.account_id!;

  // 1) Zámek
  const asset = await prisma.$transaction(async (tx) => {
    const a = await tx.marketingAsset.findUnique({ where: { id: assetId }, include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } } });
    if (!a) throw new PublishBlockedError('Podklad nenalezen', 404);
    if (a.stav === 'PUBLISHING' || a.stav === 'PUBLISHED') throw new PublishBlockedError('Podklad se už publikuje nebo je publikovaný.', 409);
    await tx.marketingAsset.update({
      where: { id: assetId },
      data: { stav: 'PUBLISHING', chyba_zprava: null, ...(caption !== undefined ? { titulek: caption } : {}) },
    });
    return a;
  });

  const finalCaption = [caption ?? asset.titulek ?? '', asset.hashtagy ?? ''].filter(Boolean).join('\n\n').slice(0, 2200);

  try {
    let containerId = asset.meta_media_id;

    if (!containerId) {
      if (asset.typ === 'REEL') {
        if (!asset.video_cesta) throw new PublishBlockedError('Reel ještě nemá vyrenderované video.');
        const problems = await preflightReel(asset.video_cesta);
        if (problems.length) throw new PublishBlockedError(`Video neprošlo kontrolou pro Instagram: ${problems.join(' ')}`);
        ({ id: containerId } = await graph('POST', `${igUser}/media`, {
          media_type: 'REELS', video_url: signedMediaUrl(asset.id), caption: finalCaption, share_to_feed: 'true',
        }, token));
      } else if (asset.typ === 'CAROUSEL') {
        const photos = asset.zakazka.fotky.filter(f => /\.(jpe?g)$/i.test(f.url_cesta)).slice(0, 10);
        if (photos.length < 2) throw new PublishBlockedError('Carousel potřebuje alespoň 2 fotky JPEG u zakázky (max. 10).');
        const children: string[] = [];
        for (const f of photos) {
          const { id } = await graph('POST', `${igUser}/media`, {
            image_url: `${status.publicBaseUrl}${f.url_cesta}`, is_carousel_item: 'true',
          }, token);
          children.push(id);
        }
        ({ id: containerId } = await graph('POST', `${igUser}/media`, {
          media_type: 'CAROUSEL', children: children.join(','), caption: finalCaption,
        }, token));
      } else {
        throw new PublishBlockedError(`Typ ${asset.typ} zatím nelze publikovat.`);
      }
      await prisma.marketingAsset.update({ where: { id: assetId }, data: { meta_media_id: containerId } });
    }

    await waitForContainer(containerId!, token);
    const { id: igPostId } = await graph('POST', `${igUser}/media_publish`, { creation_id: containerId! }, token);
    const { permalink = null } = await graph('GET', igPostId, { fields: 'permalink' }, token).catch(() => ({ permalink: null }));

    const now = new Date();
    await prisma.marketingAsset.update({
      where: { id: assetId },
      data: { stav: 'PUBLISHED', ig_post_id: igPostId, permalink, publikovano_kdy: now, schvaleno_kdy: asset.schvaleno_kdy ?? now },
    });
    const sameDay = cfg.last_reset_date.toDateString() === now.toDateString();
    await prisma.socialIntegrationConfig.update({
      where: { id: cfg.id },
      data: sameDay ? { published_today: { increment: 1 } } : { published_today: 1, last_reset_date: now },
    });
    await recordOrderEvent(asset.zakazka_id, 'ASSET_PUBLISHED', null, null, { assetId, igPostId, permalink });
    return { permalink, igPostId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.marketingAsset.update({ where: { id: assetId }, data: { stav: 'FAILED', chyba_zprava: message } });
    await recordOrderEvent(asset.zakazka_id, 'PUBLISH_FAILED', null, null, { assetId, error: message });
    throw err;
  }
}
