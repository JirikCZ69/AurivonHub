/**
 * Automatické návrhy pro Instagram po dokončení zakázky.
 *
 * Přepnutí zakázky na „Hotovo" / „Na prodej" zapíše OrderEvent AUTO_DRAFTS_REQUESTED (orderEvents.ts).
 * Tahle smyčka na pozadí (vlastní, aby dlouhý střih neblokoval publikování) ho vyřídí:
 *   1. REEL — ze všech použitelných natáčení zakázky (stejná pravidla jako okno „Nový reel"):
 *      popisek z fakt zakázky, pak střih přes /api/media/render (stejná cesta jako ruční tlačítko).
 *   2. CAROUSEL — z fotek JPEG zakázky (max. 10, v pořadí): popisek + slidy (ořez, barvy, text, logo).
 * Nic se nepublikuje ani neplánuje — hodinář návrhy jen zkontroluje a schválí.
 *
 * Pravidla, aby automat nedělal chyby:
 *  - nikdy nezakládá duplikát: reel ze stejných natáčení / carousel u zakázky už existuje → přeskočí,
 *  - nestříhá souběžně s jiným střihem (počká), na natáčení, které se ještě nahrává, počká až 2 h,
 *  - výsledek (i důvod, proč něco nevzniklo) zapíše jako AUTO_DRAFTS_DONE — žádné nekonečné opakování,
 *  - restart Hubu uprostřed: požadavek bez DONE se zpracuje znovu, střih převezme stejný reel.
 */
import prisma from '@/lib/prisma';
import { isCarouselPhoto } from '@/lib/carouselPhoto';
import { recordOrderEvent } from '@/lib/orderEvents';
import { normalizeOrderState } from '@/lib/orderStates';
import { generatePostCaption } from '@/lib/postCaption';
import { renderCarousel } from '@/lib/carousel';
import { reelCaptionPreview, usableRecordingIds } from '@/lib/reelSources';
import { maybeRefreshBestTimes } from '@/lib/bestTimes';

const WAIT_FOR_UPLOADS_MS = 2 * 3600_000;
const RENDER_TIMEOUT_MS = 16 * 60_000;
const g = globalThis as unknown as { __aurivonAutoDrafts?: { started: boolean; busy: boolean } };

/** Nejstarší zakázka s nevyřízeným požadavkem na návrhy. */
async function nextRequest(): Promise<{ orderId: number; requestedAt: Date } | null> {
  const events = await prisma.orderEvent.findMany({
    where: { typ: { in: ['AUTO_DRAFTS_REQUESTED', 'AUTO_DRAFTS_DONE'] } },
    select: { id: true, zakazka_id: true, typ: true, vytvoreno: true },
    orderBy: { id: 'asc' },
  });
  const last = new Map<number, { req?: { id: number; at: Date }; done?: number }>();
  for (const e of events) {
    const s = last.get(e.zakazka_id) ?? {};
    if (e.typ === 'AUTO_DRAFTS_REQUESTED') s.req = { id: e.id, at: e.vytvoreno };
    else s.done = e.id;
    last.set(e.zakazka_id, s);
  }
  const pending = [...last.entries()]
    .filter(([, s]) => s.req && (s.done === undefined || s.done < s.req.id))
    .sort((a, b) => a[1].req!.id - b[1].req!.id);
  return pending.length ? { orderId: pending[0][0], requestedAt: pending[0][1].req!.at } : null;
}

type Outcome = { id?: number; skipped?: string; error?: string };

async function draftReel(orderId: number): Promise<Outcome | 'wait'> {
  const { usable, waiting } = await usableRecordingIds(orderId);
  if (!usable.length) return waiting ? 'wait' : { skipped: 'Žádné natáčení, ze kterého jde reel sestříhat.' };
  const key = JSON.stringify([...usable].sort((a, b) => a - b));
  const existing = await prisma.marketingAsset.findMany({
    where: { zakazka_id: orderId, typ: 'REEL', stav: { notIn: ['REJECTED'] } },
    select: { id: true, stav: true, natoceni_json: true, zaznam_id: true, video_cesta: true },
  });
  const same = existing.find(a => (a.natoceni_json ?? (a.zaznam_id ? JSON.stringify([a.zaznam_id]) : null)) === key);
  if (same && (same.video_cesta || !['FAILED', 'PENDING'].includes(same.stav))) return { skipped: `Reel z těchto natáčení už existuje (#${same.id}).`, id: same.id };
  if (await prisma.marketingAsset.count({ where: { stav: 'PROCESSING' } })) return 'wait'; // jiný střih běží

  let caption: { caption: string; hashtags: string } | null = null;
  try { caption = await reelCaptionPreview(orderId, usable); } catch (e) { console.warn('[AUTO] popisek reelu:', e); }

  const port = process.env.PORT || '3000';
  const res = await fetch(`http://127.0.0.1:${port}/api/media/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aurivon-agent-key': process.env.HUB_AGENT_KEY || '' },
    body: JSON.stringify({ orderId, recordingIds: usable, ...(caption ? { caption: caption.caption, hashtags: caption.hashtags } : {}) }),
    signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409) return 'wait';
  if (!res.ok) return { error: data.error || `Střih selhal (HTTP ${res.status}).`, id: data.asset?.id };
  return { id: data.asset?.id };
}

async function draftCarousel(orderId: number): Promise<Outcome> {
  const order = await prisma.zakazka.findUnique({
    where: { id: orderId }, include: { dily: { include: { dil: true } }, fotky: { orderBy: { orderIndex: 'asc' } } },
  });
  if (!order) return { skipped: 'Zakázka neexistuje.' };
  const usable = order.fotky.filter(isCarouselPhoto);
  if (usable.length < 2) return { skipped: 'Zakázka nemá aspoň 2 použitelné fotky.' };
  const existing = await prisma.marketingAsset.findFirst({
    where: { zakazka_id: orderId, typ: 'CAROUSEL', stav: { notIn: ['REJECTED'] } }, select: { id: true },
  });
  if (existing) return { skipped: `Carousel u zakázky už existuje (#${existing.id}).`, id: existing.id };

  const { caption, hashtags, note } = await generatePostCaption(order, { type: 'CAROUSEL' });
  const asset = await prisma.marketingAsset.create({
    data: {
      zakazka_id: orderId, faze: normalizeOrderState(order.stav) === 'Na prodej' ? 'FLIP' : 'SERVIS', typ: 'CAROUSEL',
      stav: 'READY_FOR_REVIEW', hook_index: 0, titulek: caption, hashtagy: hashtags, chyba_zprava: note,
      kandidati_json: JSON.stringify({ photoIds: usable.slice(0, 10).map(f => f.id) }),
    },
  });
  try { await renderCarousel(asset.id); } catch (e) {
    // Slidy si karta umí vyrobit sama při otevření; návrh tedy platí i tak.
    return { id: asset.id, error: `Slidy se zatím nevyrobily: ${e instanceof Error ? e.message : e}` };
  }
  return { id: asset.id };
}

async function processOne(): Promise<void> {
  const req = await nextRequest();
  if (!req) return;
  const { orderId, requestedAt } = req;
  const order = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { stav: true } });
  const state = order ? normalizeOrderState(order.stav) : null;
  if (!order || (state !== 'Hotovo' && state !== 'Na prodej')) {
    await recordOrderEvent(orderId, 'AUTO_DRAFTS_DONE', null, null, { skipped: 'Zakázka už není dokončená — návrhy se nevytvořily.' });
    return;
  }

  let reel: Outcome | 'wait';
  try { reel = await draftReel(orderId); } catch (e) { reel = { error: e instanceof Error ? e.message : String(e) }; }
  if (reel === 'wait' && Date.now() - requestedAt.getTime() < WAIT_FOR_UPLOADS_MS) return; // zkusí za chvíli znovu
  if (reel === 'wait') reel = { skipped: 'Natáčení se nestihlo připravit do 2 h — reel vytvořte ručně („Nový reel“).' };

  let carousel: Outcome;
  try { carousel = await draftCarousel(orderId); } catch (e) { carousel = { error: e instanceof Error ? e.message : String(e) }; }

  await recordOrderEvent(orderId, 'AUTO_DRAFTS_DONE', null, null, { reel, carousel });
  console.log(`[AUTO] Zakázka #${orderId}: reel ${JSON.stringify(reel)}, carousel ${JSON.stringify(carousel)}`);
}

export function startAutoDrafts() {
  const state = (g.__aurivonAutoDrafts ??= { started: false, busy: false });
  if (state.started) return;
  state.started = true;
  const tick = async () => {
    if (state.busy) return;
    state.busy = true;
    try { await processOne(); } catch (err) { console.error('[AUTO] Chyba:', err); }
    // Nejlepší časy slotů ze statistik — jednou týdně (síť, ne DB), proto tady a ne v plánovači publikací.
    try { await maybeRefreshBestTimes(); } catch (err) { console.error('[SLOTY] Chyba:', err); } finally { state.busy = false; }
  };
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, 2 * 60_000).unref?.();
  console.log('[AUTO] Automatické návrhy po dokončení zakázky spuštěny.');
}
