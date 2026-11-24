/**
 * Instagram API s přihlášením přes Instagram (graph.instagram.com) — bez Facebook stránky.
 * Publikace Reels, fotek a carouselů + obnova long-lived tokenu (60 dní).
 *
 * Předpoklady (Nastavení → Instagram):
 *  - long-lived Instagram User token z Meta App Dashboardu (ID účtu a jméno se doplní samo přes /me),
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
import { withRetry } from '@/lib/retry';
import { recordOrderEvent } from '@/lib/orderEvents';
import { currentSlides, parseCarouselJson, renderCarousel } from '@/lib/carousel';

const execFileAsync = promisify(execFile);
const API_VERSION = process.env.IG_API_VERSION || 'v27.0';
/**
 * Dva druhy tokenů z Meta App Dashboardu:
 *  - „IG…“ (API setup with Instagram login) → graph.instagram.com, obnova přes ig_refresh_token,
 *  - „EAA…“ (API setup with Unified login / Facebook Login for Business) → graph.facebook.com,
 *    endpointy /{ig-id}/media, /media_publish… jsou stejné. /me ID Instagram účtu nevrací,
 *    proto se zadává ručně (Meta ho ukazuje pod jménem účtu v Generate access tokens).
 */
export const isFacebookToken = (token: string) => token.startsWith('EAA');
const graphBase = (token: string) =>
  `https://graph.${isFacebookToken(token) ? 'facebook' : 'instagram'}.com/${API_VERSION}`;
const MEDIA_LINK_TTL_S = 2 * 60 * 60;

export interface InstagramStatus {
  ready: boolean;
  username: string | null;
  tokenKind: 'facebook' | 'instagram' | null;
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

  if (!cfg?.access_token) problems.push('Instagram není připojený — vložte token v Nastavení.');
  else if (!cfg.account_id) problems.push('Token se nepodařilo ověřit (chybí ID účtu) — vložte ho znovu.');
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
    username: parseMeta(cfg?.metadata_json).username ?? null,
    tokenKind: cfg?.access_token ? (isFacebookToken(cfg.access_token) ? 'facebook' : 'instagram') : null,
    problems,
    accountId: cfg?.account_id ?? null,
    tokenExpiresAt: cfg?.token_expires_at?.toISOString() ?? null,
    daysRemaining,
    publicBaseUrl,
    dailyLimit: cfg?.safe_daily_limit ?? 1,
    publishedToday: sameDay ? cfg?.published_today ?? 0 : 0,
  };
}

export function parseMeta(json: string | null | undefined): { username?: string; accountType?: string; tokenKind?: string } {
  try { return json ? JSON.parse(json) : {}; } catch { return {}; }
}

/* ---------- Připojení a obnova tokenu ---------- */

export class InstagramApiError extends Error {
  constructor(message: string, public readonly code?: number) { super(message); }
}

/**
 * Ověří token přes /me, uloží ID účtu a jméno a rovnou zkusí token obnovit
 * (obnova vrací přesnou expiraci). Token mladší 24 h obnovit nejde — expirace pak
 * zůstane neznámá a plánovač ji doplní při první úspěšné obnově. Nic se nedomýšlí.
 */
export async function connectInstagramToken(token: string, accountId?: string) {
  if (isFacebookToken(token)) return connectFacebookToken(token, accountId);
  const me = await graph('GET', 'me', { fields: 'user_id,username,account_type' }, token);
  if (!me.user_id) throw new InstagramApiError('Instagram nevrátil ID účtu — token není Instagram User token.');
  if (me.account_type && !['BUSINESS', 'MEDIA_CREATOR'].includes(me.account_type)) {
    throw new InstagramApiError(`Účet @${me.username} není profesionální (typ ${me.account_type}). Publikace přes API vyžaduje Business nebo Creator účet.`);
  }
  const refreshed = await refreshToken(token).catch(() => null);
  const data = {
    access_token: refreshed?.token ?? token,
    token_expires_at: refreshed?.expiresAt ?? null,
    account_id: String(me.user_id),
    metadata_json: JSON.stringify({ username: me.username, accountType: me.account_type }),
  };
  await prisma.socialIntegrationConfig.upsert({
    where: { platform: 'instagram' },
    update: data,
    create: { platform: 'instagram', safe_daily_limit: 3, ...data },
  });
  return { username: me.username as string, accountId: String(me.user_id), expiresAt: data.token_expires_at };
}

/**
 * Token „EAA…“: ID Instagram účtu se zadá ručně (nebo se najde přes propojenou FB stránku),
 * ověří se načtením účtu a zjistí se expirace (Meta ji u tokenů bez expirace nevrací → null).
 */
async function connectFacebookToken(token: string, accountId?: string) {
  let igId = accountId?.trim() || '';
  if (!igId) {
    const pages = await graph('GET', 'me/accounts', { fields: 'instagram_business_account' }, token).catch(() => ({ data: [] }));
    igId = (pages.data as { instagram_business_account?: { id: string } }[] | undefined)
      ?.find(p => p.instagram_business_account)?.instagram_business_account?.id ?? '';
  }
  if (!/^\d{5,25}$/.test(igId)) {
    throw new InstagramApiError('U tokenu začínajícího „EAA“ zadejte i ID Instagram účtu (číslo pod jménem účtu v Meta → Generate access tokens).');
  }
  const acc = await graph('GET', igId, { fields: 'id,username' }, token);
  if (!acc.username) throw new InstagramApiError('Token k tomuto Instagram účtu nemá přístup.');
  const expiresAt = await facebookTokenExpiry(token);
  const data = {
    access_token: token,
    token_expires_at: expiresAt,
    account_id: String(acc.id),
    metadata_json: JSON.stringify({ username: acc.username, tokenKind: 'facebook' }),
  };
  await prisma.socialIntegrationConfig.upsert({
    where: { platform: 'instagram' },
    update: data,
    create: { platform: 'instagram', safe_daily_limit: 3, ...data },
  });
  return { username: acc.username as string, accountId: String(acc.id), expiresAt };
}

/** Expirace „EAA…“ tokenu z /oauth/access_token_info; bez expires_in token nevyprší → null. */
export async function facebookTokenExpiry(token: string): Promise<Date | null> {
  const res = await fetch(`https://graph.facebook.com/oauth/access_token_info?${new URLSearchParams({ access_token: token })}`,
    { signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new InstagramApiError(`Token je neplatný: ${data.error?.message || res.status}`);
  return Number(data.expires_in) > 0 ? new Date(Date.now() + Number(data.expires_in) * 1000) : null;
}

/** GET graph.instagram.com/refresh_access_token — prodlouží long-lived token o 60 dní. */
export async function refreshToken(token: string): Promise<{ token: string; expiresAt: Date }> {
  const url = `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token || !Number(data.expires_in)) {
    throw new InstagramApiError(`Obnova tokenu selhala: ${data.error?.message || res.status}`);
  }
  return { token: data.access_token, expiresAt: new Date(Date.now() + Number(data.expires_in) * 1000) };
}

/* ---------- Podepsané veřejné odkazy na média (pro stažení Metou) ---------- */

export type MediaKind = 'media' | 'photo' | 'photo-full' | 'cover' | 'slide';

function mediaSig(kind: MediaKind, id: number, exp: number): string {
  const secret = process.env.AUTH_SECRET || '';
  return crypto.createHmac('sha256', secret).update(`${kind}:${id}:${exp}`).digest('base64url');
}

function signedUrl(kind: MediaKind, id: number): string {
  const base = process.env.PUBLIC_MEDIA_BASE_URL!.replace(/\/$/, '');
  const exp = Math.floor(Date.now() / 1000) + MEDIA_LINK_TTL_S;
  const path = kind === 'media' ? `${id}` : `${kind}/${id}`;
  return `${base}/api/media/public/${path}?exp=${exp}&sig=${mediaSig(kind, id, exp)}`;
}

/** Podepsaný odkaz na video podkladu. */
export const signedMediaUrl = (assetId: number) => signedUrl('media', assetId);
/** Podepsaný odkaz na fotku zakázky (carousel). */
export const signedPhotoUrl = (photoId: number) => signedUrl('photo', photoId);
/** Podepsaný odkaz na fotku zakázky v plném rozlišení bez ořezu (eBay). */
export const signedPhotoFullUrl = (photoId: number) => signedUrl('photo-full', photoId);
/** Podepsaný odkaz na obálku reelu (snímek vybraný střihačem). */
export const signedCoverUrl = (assetId: number) => signedUrl('cover', assetId);
/** Slide carouselu: id = assetId × 100 + pořadí slidu (0–99). */
export const signedSlideUrl = (assetId: number, index: number) => signedUrl('slide', assetId * 100 + index);

export function verifyMediaSignature(id: number, exp: number, sig: string, kind: MediaKind = 'media'): boolean {
  if (!process.env.AUTH_SECRET || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = Buffer.from(mediaSig(kind, id, exp));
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

export async function graph(method: 'GET' | 'POST', path: string, params: Record<string, string>, token: string) {
  const qs = new URLSearchParams(params);
  const headers = { Authorization: `Bearer ${token}` };
  const res = method === 'GET'
    ? await fetch(`${graphBase(token)}/${path}?${qs}`, { headers, signal: AbortSignal.timeout(30_000) })
    : await fetch(`${graphBase(token)}/${path}`, { method: 'POST', headers, body: qs, signal: AbortSignal.timeout(60_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new InstagramApiError(`Instagram API ${res.status}: ${data.error?.message || 'neznámá chyba'}`, data.error?.code);
  }
  return data;
}

/** Meta kontejner už nejde použít (chyba, vypršel) — další pokus si vyrobí nový. */
class ContainerDeadError extends Error {}
/** Kontejner už je publikovaný: předchozí pokus prošel, jen se nezapsal. Znovu ho posílat by byl druhý příspěvek. */
class AlreadyPublishedError extends Error {}

async function waitForContainer(containerId: string, token: string, timeoutMs = 300_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { status_code, status } = await graph('GET', containerId, { fields: 'status_code,status' }, token);
    if (status_code === 'FINISHED') return;
    if (status_code === 'PUBLISHED') throw new AlreadyPublishedError('Příspěvek už na Instagramu je (předchozí pokus prošel, jen se nezapsal). Zkontrolujte profil a znovu ho neposílejte.');
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new ContainerDeadError(`Meta zpracování selhalo: ${status || status_code}`);
    await new Promise(r => setTimeout(r, 10_000));
  }
  throw new Error('Meta video stále zpracovává (timeout). Zkuste publikaci znovu — kontejner se použije opakovaně.');
}

/** Z těchto stavů jde podklad publikovat (ne z rozdělaného střihu ani ze zamítnutého návrhu). */
export const PUBLISHABLE_STATES = ['READY_FOR_REVIEW', 'APPROVED', 'SCHEDULED', 'FAILED'];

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
  const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId }, include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } } });
  if (!asset) throw new PublishBlockedError('Podklad nenalezen', 404);
  // Jiný popisek než u připraveného kontejneru → kontejner nese starý text, vyrobí se nový.
  const captionChanged = caption !== undefined && caption !== asset.titulek;
  const lock = await prisma.marketingAsset.updateMany({
    where: { id: assetId, stav: { in: PUBLISHABLE_STATES } },
    data: { stav: 'PUBLISHING', chyba_zprava: null, ...(caption !== undefined ? { titulek: caption } : {}), ...(captionChanged ? { meta_media_id: null } : {}) },
  });
  if (lock.count !== 1) throw new PublishBlockedError('Podklad se už publikuje, je publikovaný, stříhá se, nebo není schválený k publikaci.', 409);

  const finalCaption = [caption ?? asset.titulek ?? '', asset.hashtagy ?? ''].filter(Boolean).join('\n\n').slice(0, 2200);

  try {
    let containerId = captionChanged ? null : asset.meta_media_id;

    if (!containerId) {
      if (asset.typ === 'REEL') {
        if (!asset.video_cesta) throw new PublishBlockedError('Reel ještě nemá vyrenderované video.');
        const problems = await preflightReel(asset.video_cesta);
        if (problems.length) throw new PublishBlockedError(`Video neprošlo kontrolou pro Instagram: ${problems.join(' ')}`);
        // Obálka: snímek vybraný střihačem (hotové hodinky / nejostřejší záběr bez titulku); bez ní IG vezme 1. snímek.
        const cover: Record<string, string> = asset.thumbnail_cesta && fs.existsSync(asset.thumbnail_cesta) ? { cover_url: signedCoverUrl(asset.id) } : {};
        ({ id: containerId } = await graph('POST', `${igUser}/media`, {
          media_type: 'REELS', video_url: signedMediaUrl(asset.id), caption: finalCaption, share_to_feed: 'true', ...cover,
        }, token));
      } else if (asset.typ === 'CAROUSEL') {
        // Slidy z náhledu v Hubu (ořez na hodinky, barvy, text, závěr) — co hodinář viděl, to jde ven.
        // Bez platných slidů (starý post / změněný výběr) se vyrobí teď se stejným nastavením jako náhled.
        let cj = parseCarouselJson(asset.kandidati_json);
        const ids = cj.photoIds?.length ? cj.photoIds : asset.zakazka.fotky.filter(f => /\.jpe?g$/i.test(f.url_cesta)).slice(0, 10).map(f => f.id);
        if (!currentSlides(cj, ids)) cj = parseCarouselJson((await renderCarousel(asset.id)).kandidati_json);
        const slides = currentSlides(cj, cj.photoIds ?? []);
        if (!slides || slides.length < 2) throw new PublishBlockedError('Carousel potřebuje alespoň 2 fotky JPEG u zakázky (max. 10).');
        const children: string[] = [];
        for (let i = 0; i < Math.min(slides.length, 10); i++) {
          const { id } = await graph('POST', `${igUser}/media`, {
            image_url: signedSlideUrl(asset.id, i), is_carousel_item: 'true',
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

    // Příspěvek je venku. Další chyby už nesmí podklad označit za neúspěšný (opakování = druhý příspěvek).
    const now = new Date();
    await withRetry(() => prisma.marketingAsset.update({
      where: { id: assetId },
      data: { stav: 'PUBLISHED', ig_post_id: igPostId, permalink, publikovano_kdy: now, schvaleno_kdy: asset.schvaleno_kdy ?? now },
    }));
    try {
      const sameDay = cfg.last_reset_date.toDateString() === now.toDateString();
      await prisma.socialIntegrationConfig.update({
        where: { id: cfg.id },
        data: sameDay ? { published_today: { increment: 1 } } : { published_today: 1, last_reset_date: now },
      });
      await recordOrderEvent(asset.zakazka_id, 'ASSET_PUBLISHED', null, null, { assetId, igPostId, permalink });
    } catch (afterErr) {
      console.error('[INSTAGRAM] Příspěvek je publikovaný, ale nezapsal se počet nebo událost:', afterErr);
    }

    // Automatické uvolnění gigabajtů surových záběrů (footage/raw a proxy) po úspěšném odeslání na Instagram
    try {
      const { cleanupRawFootageAfterPublish } = await import('@/lib/storageRotation');
      await cleanupRawFootageAfterPublish(asset);
    } catch (cleanErr) {
      console.warn('[STORAGE ROTATION] Varování při uvolňování místa po publikaci:', cleanErr);
    }

    return { permalink, igPostId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.marketingAsset.update({
      where: { id: assetId },
      data: { stav: 'FAILED', chyba_zprava: message, ...(err instanceof ContainerDeadError ? { meta_media_id: null } : {}) },
    });
    await recordOrderEvent(asset.zakazka_id, 'PUBLISH_FAILED', null, null, { assetId, error: message });
    throw err;
  }
}

