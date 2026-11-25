/**
 * Příjem záznamu z iPhonu (fáze 1):
 *  - nahrávání po kouscích s navázáním po výpadku (soubor `<cíl>.upload`, offset = skutečná velikost na disku),
 *  - po dokončení souboru fronta přípravy (ingestQueue → pipeline/ingest/prepare_file.py),
 *  - po přípravě všech souborů synchronizace značek ze Studia přes pípnutí v audiu (fallback: metadata iPhonu).
 */
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import prisma from '@/lib/prisma';
import { orderFolder } from '@/lib/workspace';
import { recordOrderEvent, orderEventEmitter } from '@/lib/orderEvents';
import { autoAdvance, stateFromRecordingName } from '@/lib/autoAdvance';
import type { OrderStatus } from '@/types/domain';
import { isVideoHead } from '@/lib/imageCheck';
import { MAX_VIDEO_BYTES, UploadError, VIDEO_EXT, safeExtension } from '@/lib/uploads';

export const CHUNK_BYTES = 8 * 1024 * 1024; // pod 10 MB limitem bufferu proxy a rozumné pro mobilní síť
const UPLOAD_SUFFIX = '.upload';            // ne „.part" — ten maže startovní úklid po 2 h

/* ---------- Registrace souboru ---------- */

export interface RegisterInput { orderId: number; name: string; size: number; lastModified?: number; zaznamId?: number }

/**
 * Založí (nebo vrátí rozpracovaný) soubor záznamu. Stejný název + velikost u zakázky = tentýž soubor,
 * takže po obnovení stránky nebo pádu se nahrávání naváže místo duplikátu.
 */
export async function registerFile({ orderId, name, size, lastModified, zaznamId }: RegisterInput) {
  const ext = safeExtension(name, VIDEO_EXT);
  if (name.length > 255) throw new UploadError('Název souboru je příliš dlouhý');
  if (!Number.isSafeInteger(size) || size <= 0) throw new UploadError('Neplatná velikost souboru');
  if (size > MAX_VIDEO_BYTES) throw new UploadError(`Soubor překračuje limit ${Math.round(MAX_VIDEO_BYTES / 1024 ** 3)} GB`, 413);

  const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
  if (!order) throw new UploadError(`Zakázka #${orderId} neexistuje`, 404);

  const existing = await prisma.zaznamSoubor.findFirst({
    where: { nazev: name, velikost: size, zaznam: { zakazka_id: orderId } },
    orderBy: { id: 'desc' },
  });
  if (existing && existing.stav !== 'FAILED') {
    const received = existing.stav === 'UPLOADING' ? await diskSize(existing.cesta + UPLOAD_SUFFIX) : existing.velikost;
    return { file: existing, received, duplicate: existing.stav !== 'UPLOADING' };
  }

  // Natáčení vybrané v iPhone Drop; bez výběru nejnovější natáčení, které ještě nemá video.
  let zaznam = zaznamId
    ? await prisma.zaznam.findFirst({ where: { id: zaznamId, zakazka_id: orderId } })
    : await prisma.zaznam.findFirst({ where: { zakazka_id: orderId, soubory: { none: {} } }, orderBy: { id: 'desc' } });
  if (zaznamId && !zaznam) throw new UploadError('Vybrané natáčení u zakázky neexistuje (smazané?). Obnovte stránku.', 404);
  if (!zaznam) zaznam = await prisma.zaznam.create({ data: { zakazka_id: orderId } });
  else if (zaznam.stav !== 'UPLOADING') {
    zaznam = await prisma.zaznam.update({ where: { id: zaznam.id }, data: { stav: 'UPLOADING', dokonceno: null } });
  }

  const dir = path.join(orderFolder(order, true)!, 'footage', 'raw');
  await fsp.mkdir(dir, { recursive: true });
  const base = path.basename(name, path.extname(name)).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'video';
  const cesta = path.join(dir, `${base}_${crypto.randomBytes(4).toString('hex')}${ext}`);

  const file = await prisma.zaznamSoubor.create({
    data: {
      zaznam_id: zaznam.id,
      upload_id: crypto.randomBytes(16).toString('hex'),
      nazev: name,
      cesta,
      velikost: size,
      upraveno_iphone: lastModified && lastModified > 946684800000 && lastModified < Date.now() + 86_400_000 ? new Date(lastModified) : null,
    },
  });
  return { file, received: 0, duplicate: false };
}

async function diskSize(p: string): Promise<number> {
  try { return (await fsp.stat(p)).size; } catch { return 0; }
}

/* ---------- Kousky ---------- */

const locks = new Map<string, Promise<unknown>>();
/** Jeden zápis do souboru najednou (dva souběžné PUTy by data proložily). */
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  return next.finally(() => { if (locks.get(key) === next) locks.delete(key); });
}

export async function uploadStatus(uploadId: string) {
  const f = await prisma.zaznamSoubor.findUnique({ where: { upload_id: uploadId } });
  if (!f) throw new UploadError('Nahrávání nenalezeno', 404);
  const received = f.stav === 'UPLOADING' ? await diskSize(f.cesta + UPLOAD_SUFFIX) : f.velikost;
  return { fileId: f.id, size: f.velikost, received, stav: f.stav };
}

/**
 * Připojí kousek na pozici `offset`. Pravdou je velikost souboru na disku: nesedí-li offset
 * (předchozí kousek se zapsal jen zčásti), vrátí 409 se skutečnou pozicí a klient pokračuje odtud.
 */
export async function appendChunk(uploadId: string, offset: number, chunk: Buffer) {
  return withLock(uploadId, async () => {
    const f = await prisma.zaznamSoubor.findUnique({ where: { upload_id: uploadId } });
    if (!f) throw new UploadError('Nahrávání nenalezeno', 404);
    if (f.stav !== 'UPLOADING') return { received: f.velikost, done: true };

    const part = f.cesta + UPLOAD_SUFFIX;
    const current = await diskSize(part);
    if (offset !== current) {
      const err = new UploadError(`Pozice nesedí (server má ${current} B)`, 409) as UploadError & { received?: number };
      err.received = current;
      throw err;
    }
    if (chunk.length === 0) throw new UploadError('Prázdný kousek');
    if (chunk.length > CHUNK_BYTES) throw new UploadError('Kousek je větší než 8 MB', 413);
    if (current + chunk.length > f.velikost) throw new UploadError('Kousek přesahuje deklarovanou velikost souboru');

    if (offset === 0 && !isVideoHead(chunk)) throw new UploadError('Soubor není video (MP4 nebo MOV)', 415);
    await fsp.appendFile(part, chunk);
    const received = current + chunk.length;
    await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { prijato: received } });

    if (received === f.velikost) {
      await fsp.rename(part, f.cesta);
      await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { stav: 'UPLOADED' } });
      const zaznam = await prisma.zaznam.findUnique({ where: { id: f.zaznam_id } });
      if (zaznam) {
        await recordOrderEvent(zaznam.zakazka_id, 'VIDEO_INGESTED', null, null, { file: path.basename(f.cesta), size: f.velikost, recordingId: zaznam.id });
        orderEventEmitter.emit('order_event', { orderId: zaznam.zakazka_id, type: 'VIDEO_INGESTED', timestamp: new Date().toISOString() });
      }
      // Fronta přípravy (dynamický import kvůli cyklu ingestQueue → recordings).
      import('@/lib/ingestQueue').then(m => m.kickIngest()).catch(err => console.error('[INGEST] kick:', err));
      return { received, done: true };
    }
    return { received, done: false };
  });
}

/* ---------- Synchronizace značek ---------- */

export interface SyncResult { t0_ms: number; votes: number; method: 'CHIRP' | 'METADATA' }

/** Šířka shluku shodných posunů (detekce pípnutí + zpoždění repráku jsou v jednotkách ms). */
const CHIRP_MATCH_WINDOW_MS = 30;
/** Max. rozdíl hodin iPhonu a PC (obojí synchronizované přes internet; v testu 0,2 s). */
const MAX_CLOCK_SKEW_MS = 30_000;

/**
 * Najde posun souboru vůči hodinám PC: každé pípnutí v audiu (sekundy od začátku souboru) se spáruje
 * s každým časem pípnutí ze Studia (epoch ms) a hledá se nejhustší shluk rozdílů (okno 30 ms, při shodě počtu vyhrává těsnější).
 * Platí jen shoda ≥ 2 pípnutí — jedno samotné se může splést se šumem. Jinak fallback na metadata iPhonu.
 */
export function matchChirps(
  chirpsSec: number[],
  markerEpochMs: number[],
  opts: { natocenoMs?: number | null; durationSec?: number | null; approxEndMs?: number | null } = {},
): SyncResult | null {
  const { natocenoMs, durationSec, approxEndMs } = opts;
  // Bez jakéhokoli časového vodítka by mezi značkami z celého dne vždy vyšel nějaký náhodný shluk
  // (ověřeno na reálných datech: 142 značek → falešná shoda 6 hlasů o 10 h jinde). Pak raději nic.
  if (!natocenoMs && !approxEndMs) return null;
  // Náhradní vodítko: čas poslední úpravy souboru z iPhonu ≈ konec natáčení (může být i později).
  const inPrior = (t0: number) => natocenoMs
    ? Math.abs(t0 - natocenoMs) <= MAX_CLOCK_SKEW_MS
    : t0 >= approxEndMs! - (durationSec ?? 0) * 1000 - 10 * 60_000 && t0 <= approxEndMs! + MAX_CLOCK_SKEW_MS;

  // Každá dvojice (pípnutí, značka) dává kandidáta na posun t0. Skutečné párování se shoduje na
  // pár ms (reálné video: rozptyl 2 ms), proto úzké okno. Hodiny iPhonu i PC jdou podle internetu,
  // takže skutečné t0 leží blízko času natočení z metadat — vzdálenější shluky jsou náhoda
  // (rychle po sobě mačkaný mezerník jinde v nahrávání jinak vytvoří falešný shluk se stejným počtem hlasů).
  const diffs: number[] = [];
  for (const c of chirpsSec) {
    for (const m of markerEpochMs) {
      const t0 = m - c * 1000;
      if (!inPrior(t0)) continue;
      diffs.push(t0);
    }
  }
  diffs.sort((a, b) => a - b);

  let best: { count: number; from: number; to: number; spread: number } | null = null;
  for (let i = 0, j = 0; j < diffs.length; j++) {
    while (diffs[j] - diffs[i] > CHIRP_MATCH_WINDOW_MS) i++;
    const count = j - i + 1, spread = diffs[j] - diffs[i];
    if (!best || count > best.count || (count === best.count && spread < best.spread)) best = { count, from: i, to: j, spread };
  }
  // Bez času natočení je okno kolem času souboru široké — když v něm existuje jiný stejně silný shluk,
  // je párování nejednoznačné a raději se nepoužije (špatné přiřazení je horší než žádné).
  const ambiguous = !natocenoMs && best !== null && (() => {
    const b = best;
    for (let i = 0, j = 0; j < diffs.length; j++) {
      while (diffs[j] - diffs[i] > CHIRP_MATCH_WINDOW_MS) i++;
      const disjoint = diffs[j] < diffs[b.from] - CHIRP_MATCH_WINDOW_MS || diffs[i] > diffs[b.to] + CHIRP_MATCH_WINDOW_MS;
      if (disjoint && j - i + 1 >= b.count) return true;
    }
    return false;
  })();
  if (best && best.count >= 2 && !ambiguous) {
    const cluster = diffs.slice(best.from, best.to + 1);
    return { t0_ms: cluster[Math.floor(cluster.length / 2)], votes: best.count, method: 'CHIRP' };
  }
  if (natocenoMs) return { t0_ms: natocenoMs, votes: 0, method: 'METADATA' };
  return null;
}

/** Když jsou všechny soubory záznamu připravené: synchronizace, ingest.json, stav READY. */
export async function finalizeRecordingIfDone(zaznamId: number) {
  const zaznam = await prisma.zaznam.findUnique({ where: { id: zaznamId }, include: { soubory: true, zakazka: true } });
  if (!zaznam) return;
  if (zaznam.soubory.length === 0) {
    // Všechna videa smazaná / přesunutá → natáčení zase čeká na video.
    if (zaznam.stav !== 'CEKA_NA_VIDEO') {
      await prisma.zaznam.update({ where: { id: zaznamId }, data: { stav: 'CEKA_NA_VIDEO', dokonceno: null, chyba: null } });
    }
    return;
  }
  if (zaznam.soubory.some(f => ['UPLOADING', 'UPLOADED', 'PROCESSING'].includes(f.stav))) {
    if (zaznam.stav !== 'UPLOADING' && zaznam.soubory.some(f => f.stav === 'UPLOADING')) {
      await prisma.zaznam.update({ where: { id: zaznamId }, data: { stav: 'UPLOADING' } });
    } else if (!zaznam.soubory.some(f => f.stav === 'UPLOADING') && zaznam.stav !== 'PROCESSING') {
      await prisma.zaznam.update({ where: { id: zaznamId }, data: { stav: 'PROCESSING' } });
    }
    return;
  }

  const ready = zaznam.soubory.filter(f => f.stav === 'READY');
  const markers = await prisma.studioZnacka.findMany({ where: { zaznam_id: zaznamId }, orderBy: { start_ms: 'asc' } });
  const chirpTimes = markers.flatMap(m => (m.konec_ms ? [m.start_ms, m.konec_ms] : [m.start_ms]));
  const syncOpts = (f: (typeof ready)[number]) => ({
    natocenoMs: f.natoceno?.getTime() ?? null, durationSec: f.trvani_s, approxEndMs: f.upraveno_iphone?.getTime() ?? null,
  });

  // Pojistka proti špatnému výběru v iPhone Drop: když pípnutí ve videu nesedí na značky tohoto natáčení,
  // ale sedí na jiné natáčení téže zakázky, video se přesune tam. Ručně přiřazené video (rucne) zůstává.
  const moved = new Set<number>();
  for (const f of ready) {
    if (f.rucne) continue;
    const chirps: number[] = f.chirpy_json ? JSON.parse(f.chirpy_json) : [];
    if (!chirps.length || matchChirps(chirps, chirpTimes, syncOpts(f))?.method === 'CHIRP') continue;
    const others = await prisma.zaznam.findMany({
      where: { zakazka_id: zaznam.zakazka_id, id: { not: zaznamId } }, include: { znacky: true },
    });
    for (const o of others) {
      const times = o.znacky.flatMap(m => (m.konec_ms ? [m.start_ms, m.konec_ms] : [m.start_ms]));
      if (matchChirps(chirps, times, syncOpts(f))?.method !== 'CHIRP') continue;
      console.log(`[RECORDINGS] ${f.nazev}: pípnutí patří k natáčení #${o.id}, ne #${zaznamId} — přesouvám.`);
      await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { zaznam_id: o.id } });
      moved.add(o.id);
      break;
    }
  }
  if (moved.size) {
    for (const id of moved) await finalizeRecordingIfDone(id);
    // Prázdné natáčení založené jen nahráním (ne ve Studiu, bez značek) po přesunu nemá smysl držet.
    const left = await prisma.zaznam.findUnique({ where: { id: zaznamId }, include: { _count: { select: { soubory: true, znacky: true } } } });
    if (left && !left.zacatek && left._count.soubory === 0 && left._count.znacky === 0) {
      await prisma.zaznam.delete({ where: { id: zaznamId } });
      return;
    }
    return finalizeRecordingIfDone(zaznamId);
  }

  const filesOut = [];
  for (const f of ready.sort((a, b) => (a.natoceno?.getTime() ?? a.id) - (b.natoceno?.getTime() ?? b.id))) {
    const chirps: number[] = f.chirpy_json ? JSON.parse(f.chirpy_json) : [];
    const sync = matchChirps(chirps, chirpTimes, syncOpts(f));
    await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { t0_ms: sync?.t0_ms ?? null, sync_metoda: sync?.method ?? null } });

    const fileMarkers = sync && f.trvani_s
      ? markers
        .map(m => ({ id: m.id, start_sec: (m.start_ms - sync.t0_ms) / 1000, end_sec: m.konec_ms ? (m.konec_ms - sync.t0_ms) / 1000 : null }))
        .filter(m => m.start_sec >= 0 && m.start_sec <= f.trvani_s!)
        .map(m => ({ ...m, start_sec: round3(m.start_sec), end_sec: m.end_sec === null ? null : round3(Math.min(m.end_sec, f.trvani_s!)) }))
      : [];
    filesOut.push({
      id: f.id, name: f.nazev, path: f.cesta, proxy: f.proxy_cesta, duration_sec: f.trvani_s,
      width: f.sirka, height: f.vyska, fps: f.fps, vfr: f.vfr, hdr: f.hdr,
      recorded_at: f.natoceno?.toISOString() ?? null,
      t0_ms: sync?.t0_ms ?? null, sync: sync?.method ?? 'NONE', sync_votes: sync?.votes ?? 0, chirps_found: chirps.length,
      markers: fileMarkers,
    });
  }

  const folder = orderFolder(zaznam.zakazka, true)!;
  const manifest = {
    order_id: zaznam.zakazka_id, recording_id: zaznam.id, created_at: new Date().toISOString(),
    files: filesOut, failed: zaznam.soubory.filter(f => f.stav === 'FAILED').map(f => ({ name: f.nazev, error: f.chyba })),
  };
  await fsp.mkdir(path.join(folder, 'footage'), { recursive: true });
  await fsp.writeFile(path.join(folder, 'footage', `ingest_${zaznam.id}.json`), JSON.stringify(manifest, null, 2), 'utf8');

  const allFailed = ready.length === 0;
  await prisma.zaznam.update({
    where: { id: zaznamId },
    // Nové / jiné video = nová analýza hooků (fáze 2).
    data: { stav: allFailed ? 'FAILED' : 'READY', dokonceno: new Date(), chyba: allFailed ? 'Žádný soubor se nepodařilo připravit.' : null, analyza_stav: null },
  });
  await recordOrderEvent(zaznam.zakazka_id, allFailed ? 'RECORDING_FAILED' : 'RECORDING_READY', null, null, {
    recordingId: zaznamId, files: ready.length, markers: filesOut.reduce((n, f) => n + f.markers.length, 0),
  });
  orderEventEmitter.emit('order_event', { orderId: zaznam.zakazka_id, type: 'RECORDING_READY', timestamp: new Date().toISOString() });
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ---------- Přehled pro UI ---------- */

/** Stav hledání hooků (fáze 2) pro panel natáčení. */
function analysisSummary(stav: string | null, json: string | null, chyba: string | null) {
  let kandidatu = 0, useku = 0, gemini: 'off' | 'ok' | 'failed' = 'off';
  try {
    const a = json ? JSON.parse(json) : null;
    kandidatu = a?.candidates?.length ?? 0;
    useku = a?.timeline?.length ?? 0;
    gemini = a?.gemini?.tried ? (a.gemini.ok ? 'ok' : 'failed') : 'off';
  } catch { /* poškozené */ }
  return { stav, kandidatu, useku, gemini, chyba };
}

export async function recordingSummaries(orderId: number) {
  const zaznamy = await prisma.zaznam.findMany({
    where: { zakazka_id: orderId },
    include: {
      soubory: { orderBy: { id: 'asc' } },
      _count: { select: { znacky: true } },
      reels: { select: { id: true, stav: true }, orderBy: { id: 'desc' }, take: 1 },
    },
    orderBy: { id: 'desc' },
  });
  const markerCount = await prisma.studioZnacka.count({ where: { zakazka_id: orderId } });
  return {
    markerCount,
    recordings: zaznamy.map(z => ({
      id: z.id, nazev: z.nazev, label: recordingLabel(z), stav: z.stav, chyba: z.chyba,
      vytvoreno: z.vytvoreno, dokonceno: z.dokonceno, zacatek: z.zacatek, konec: z.konec,
      znacek: z._count.znacky, reel: z.reels[0] ?? null,
      analyza: analysisSummary(z.analyza_stav, z.analyza_json, z.analyza_chyba),
      totalSec: z.soubory.reduce((s, f) => s + (f.trvani_s ?? 0), 0),
      soubory: z.soubory.map(f => ({
        id: f.id, nazev: f.nazev, stav: f.stav, chyba: f.chyba, velikost: f.velikost, prijato: f.prijato,
        trvani_s: f.trvani_s, sirka: f.sirka, vyska: f.vyska, fps: f.fps, vfr: f.vfr, hdr: f.hdr,
        sync_metoda: f.sync_metoda, chirpu: f.chirpy_json ? (JSON.parse(f.chirpy_json) as number[]).length : null,
        upload_id: f.stav === 'UPLOADING' ? f.upload_id : null,
      })),
    })),
  };
}

/** Rozpracovaná nahrávání, která 7 dní nepokročila: smazat zbytek a označit FAILED. */
export async function cleanupStaleUploads() {
  const stale = await prisma.zaznamSoubor.findMany({ where: { stav: 'UPLOADING' } });
  for (const f of stale) {
    const part = f.cesta + UPLOAD_SUFFIX;
    let mtime = f.vytvoreno.getTime();
    try { mtime = fs.statSync(part).mtimeMs; } catch { /* nic nenahráno */ }
    if (Date.now() - mtime > 7 * 24 * 3600_000) {
      await fsp.unlink(part).catch(() => {});
      await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { stav: 'FAILED', chyba: 'Nahrávání 7 dní nepokračovalo — zrušeno.' } });
      await finalizeRecordingIfDone(f.zaznam_id);
    }
  }
}

/* ---------- Natáčení (víc záznamů u jedné zakázky) ---------- */

const fmtCz = (d: Date) =>
  d.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

/** „Demontáž · 13. 11. 14:02" — název, a když chybí, aspoň kdy se točilo. */
export function recordingLabel(z: { nazev: string | null; zacatek: Date | null; vytvoreno: Date }) {
  const when = fmtCz(z.zacatek ?? z.vytvoreno);
  return z.nazev ? `${z.nazev} · ${when}` : `Natáčení ${when}`;
}

type LabelSource = { id: number; nazev: string | null; zacatek: Date | null; vytvoreno: Date; maVideo: boolean };

/**
 * Popisek reelu podle natáčení, ze kterých je: „Demontáž", „Demontáž + Čištění",
 * a když jsou to všechna natáčení zakázky s videem (víc než jedno), „Celý servis".
 */
export function reelSourceLabel(ids: number[], orderRecordings: LabelSource[]) {
  const picked = orderRecordings.filter(z => ids.includes(z.id))
    .sort((a, b) => (a.zacatek ?? a.vytvoreno).getTime() - (b.zacatek ?? b.vytvoreno).getTime());
  if (!picked.length) return null;
  if (picked.length === 1) return recordingLabel(picked[0]);
  const names = picked.map(z => z.nazev ?? recordingLabel(z)).join(' + ');
  const withVideo = orderRecordings.filter(z => z.maVideo);
  return withVideo.length > 1 && withVideo.every(z => ids.includes(z.id)) ? `Celý servis (${names})` : names;
}

/**
 * Nové natáčení. Ze Studia (fromStudio) při odpočtu — značky pak patří jen k němu;
 * z iPhone Drop pro video bez značek (bez času začátku).
 */
export async function createSession(orderId: number, nazev: string | null, fromStudio = false) {
  const order = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!order) throw new UploadError(`Zakázka #${orderId} neexistuje`, 404);
  const z = await prisma.zaznam.create({
    data: { zakazka_id: orderId, nazev: nazev?.trim().slice(0, 60) || null, stav: 'CEKA_NA_VIDEO', zacatek: fromStudio ? new Date() : null },
  });
  // Natáčení „Demontáž / Čištění / Olejování / Montáž" → Opravuje se, „Regulace" → Seřizování (jen dopředu).
  const target = stateFromRecordingName(z.nazev);
  if (target) {
    const from: OrderStatus[] = target === 'Seřizování' ? ['Přijato', 'Diagnostika', 'Opravuje se'] : ['Přijato', 'Diagnostika'];
    await autoAdvance(orderId, target, from, 'NATACENI', z.nazev || undefined);
  }
  return z;
}

/** Soubory videa na disku (originál, rozpracovaný kus, proxy). */
async function removeFileFromDisk(f: { cesta: string; proxy_cesta: string | null }) {
  // Proxy podle stejného pravidla jako ingestQueue (+ rozpracovaný .tmp.mp4 ze zrušené přípravy).
  const proxy = path.join(path.dirname(path.dirname(f.cesta)), 'proxy', `${path.parse(f.cesta).name}_proxy.mp4`);
  for (const p of [f.cesta, f.cesta + UPLOAD_SUFFIX, f.proxy_cesta, proxy, `${proxy}.tmp.mp4`]) {
    if (!p) continue;
    // Windows: soubor může chvíli držet ještě dobíhající FFmpeg → pár pokusů.
    for (let i = 0; ; i++) {
      try { await fsp.unlink(p); break; } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') break;
        if (i >= 9) throw new Error(`Soubor ${path.basename(p)} nejde smazat (${code}).`);
        await new Promise(r => setTimeout(r, 500));
      }
    }
  }
}

/** Smaže jedno video (i rozpracované nebo připravované) a přepočítá jeho natáčení. */
export async function deleteRecordingFile(fileId: number) {
  const f = await prisma.zaznamSoubor.findUnique({ where: { id: fileId }, include: { zaznam: true } });
  if (!f) throw new UploadError('Video nenalezeno', 404);
  const { cancelIngest } = await import('@/lib/ingestQueue');
  await cancelIngest(f.id);
  // Řádek pryč dřív než soubory: běžící nahrávání pak dostane 404 a skončí, místo aby psalo dál.
  await withLock(f.upload_id, async () => {
    await prisma.zaznamSoubor.delete({ where: { id: f.id } });
    await removeFileFromDisk(f);
  });
  // Natáčení založené jen nahráním (bez Studia a značek) bez videa nemá smysl → pryč i s ním.
  const left = await prisma.zaznam.findUnique({ where: { id: f.zaznam_id }, include: { _count: { select: { soubory: true, znacky: true } } } });
  if (left && !left.zacatek && left._count.soubory === 0 && left._count.znacky === 0) {
    await prisma.zaznam.delete({ where: { id: left.id } });
  } else {
    await finalizeRecordingIfDone(f.zaznam_id);
  }
  await recordOrderEvent(f.zaznam.zakazka_id, 'VIDEO_DELETED', null, null, { file: f.nazev, recordingId: f.zaznam_id });
  orderEventEmitter.emit('order_event', { orderId: f.zaznam.zakazka_id, type: 'VIDEO_DELETED', timestamp: new Date().toISOString() });
  return { zaznamId: f.zaznam_id };
}

/** Smaže celé natáčení: videa i značky. Už vyrenderované reely zůstanou v IG Návrzích. */
export async function deleteSession(zaznamId: number) {
  const z = await prisma.zaznam.findUnique({ where: { id: zaznamId }, include: { soubory: true, _count: { select: { znacky: true } } } });
  if (!z) throw new UploadError('Natáčení nenalezeno', 404);
  const { cancelIngest } = await import('@/lib/ingestQueue');
  for (const f of z.soubory) await cancelIngest(f.id);
  await prisma.zaznam.delete({ where: { id: zaznamId } }); // značky a soubory kaskádou, reely SetNull
  for (const f of z.soubory) await withLock(f.upload_id, () => removeFileFromDisk(f));
  try {
    const order = await prisma.zakazka.findUnique({ where: { id: z.zakazka_id } });
    const folder = order && orderFolder(order);
    if (folder) await fsp.rm(path.join(folder, 'footage', `ingest_${zaznamId}.json`), { force: true });
  } catch { /* nevadí */ }
  await recordOrderEvent(z.zakazka_id, 'RECORDING_DELETED', null, null, {
    recordingId: zaznamId, name: recordingLabel(z), files: z.soubory.length, markers: z._count.znacky,
  });
  orderEventEmitter.emit('order_event', { orderId: z.zakazka_id, type: 'RECORDING_DELETED', timestamp: new Date().toISOString() });
  return { orderId: z.zakazka_id };
}

/** Přesune video k jinému natáčení téže zakázky (ruční volba) a obě natáčení znovu synchronizuje. */
export async function moveRecordingFile(fileId: number, targetZaznamId: number) {
  const f = await prisma.zaznamSoubor.findUnique({ where: { id: fileId }, include: { zaznam: true } });
  if (!f) throw new UploadError('Video nenalezeno', 404);
  const target = await prisma.zaznam.findFirst({ where: { id: targetZaznamId, zakazka_id: f.zaznam.zakazka_id } });
  if (!target) throw new UploadError('Cílové natáčení u této zakázky neexistuje', 404);
  if (target.id === f.zaznam_id) return;
  // rucne = automatika podle pípnutí ho už nepřesune zpět.
  await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { zaznam_id: target.id, t0_ms: null, sync_metoda: null, rucne: true } });
  await finalizeRecordingIfDone(f.zaznam_id);
  await finalizeRecordingIfDone(target.id);
}

/** Přejmenování natáčení. */
export async function renameSession(zaznamId: number, nazev: string | null) {
  return prisma.zaznam.update({ where: { id: zaznamId }, data: { nazev: nazev?.trim().slice(0, 60) || null } });
}

/**
 * Jednorázový převod: značky z doby před natáčeními (bez zaznam_id) se rozdělí podle pauz > 20 min
 * na natáčení. Shluk, který časově leží ve videu existujícího záznamu, patří k tomu záznamu.
 */
export async function adoptLegacyMarkers() {
  const loose = await prisma.studioZnacka.findMany({ where: { zaznam_id: null }, orderBy: [{ zakazka_id: 'asc' }, { start_ms: 'asc' }] });
  if (!loose.length) return;
  const groups: (typeof loose)[] = [];
  for (const m of loose) {
    const g = groups.at(-1);
    const last = g?.at(-1);
    if (g && last && last.zakazka_id === m.zakazka_id && m.start_ms - (last.konec_ms ?? last.start_ms) < 20 * 60_000) g.push(m);
    else groups.push([m]);
  }
  for (const g of groups) {
    const orderId = g[0].zakazka_id;
    const from = g[0].start_ms, to = Math.max(...g.map(m => m.konec_ms ?? m.start_ms));
    const files = await prisma.zaznamSoubor.findMany({
      where: { zaznam: { zakazka_id: orderId }, t0_ms: { not: null }, trvani_s: { not: null } },
    });
    const hit = files.find(f => from < f.t0_ms! + f.trvani_s! * 1000 && to > f.t0_ms!);
    const zaznamId = hit?.zaznam_id ?? (await prisma.zaznam.create({
      data: { zakazka_id: orderId, stav: 'CEKA_NA_VIDEO', zacatek: new Date(from), konec: new Date(to) },
    })).id;
    await prisma.zaznam.updateMany({ where: { id: zaznamId, zacatek: null }, data: { zacatek: new Date(from), konec: new Date(to) } });
    await prisma.studioZnacka.updateMany({ where: { id: { in: g.map(m => m.id) } }, data: { zaznam_id: zaznamId } });
    if (hit) {
      // Reely zakázky vznikly z tohohle videa.
      await prisma.marketingAsset.updateMany({ where: { zakazka_id: orderId, typ: 'REEL', zaznam_id: null }, data: { zaznam_id: zaznamId } });
    }
    console.log(`[RECORDINGS] ${g.length} starých značek zakázky #${orderId} → natáčení #${zaznamId}`);
  }
}
