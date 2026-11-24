/**
 * Cenová nabídka zákazníkovi a její schválení na /track/<token>.
 *
 * Pravidla:
 *  - KONCEPT může hodinář libovolně upravovat; zákazník ho nevidí.
 *  - Odeslání koncept zmrazí (obsah_hash = SHA-256 kanonického obsahu). Odeslanou ani rozhodnutou verzi
 *    už nejde změnit — úprava = nová verze (předchozí odeslaná přejde na NAHRAZENO), kterou zákazník schvaluje znovu.
 *  - Rozhodnutí zákazníka je atomické (updateMany s podmínkou stav=ODESLANO + verze + hash) → dvojí odeslání
 *    nebo schválení zastaralé verze projde jen jednou / vůbec.
 *  - Doklad: čas, verze, hash obsahu, IP (z hlaviček proxy) a user-agent.
 *  - Ochrana formuláře: podepsaný „decision token" (HMAC přes AUTH_SECRET, vázaný na nabídku + verzi + hash),
 *    kontrola Origin/Sec-Fetch-Site a povinný JSON → cizí web rozhodnutí neodešle (CSRF).
 */
import crypto from 'crypto';
import type { Nabidka } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';
import { normalizeOrderState } from '@/lib/orderStates';
import { newTrackingToken } from '@/lib/trackingToken';

export type OfferItem = { typ: 'prace' | 'dil'; popis: string; mnozstvi: number; cena_kus: number };
export type OfferState = 'KONCEPT' | 'ODESLANO' | 'SCHVALENO' | 'ODMITNUTO' | 'NAHRAZENO' | 'ZRUSENO';

export const OFFER_STATE_LABEL: Record<OfferState, string> = {
  KONCEPT: 'Koncept',
  ODESLANO: 'Čeká na zákazníka',
  SCHVALENO: 'Schváleno',
  ODMITNUTO: 'Odmítnuto',
  NAHRAZENO: 'Nahrazeno novou verzí',
  ZRUSENO: 'Zrušeno',
};

export class OfferError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Validace a normalizace položek (žádné záporné ceny, rozumné délky). */
export function normalizeItems(raw: unknown): OfferItem[] {
  if (!Array.isArray(raw)) throw new OfferError('Položky nabídky chybí');
  const items: OfferItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const popis = String(o.popis ?? '').trim().slice(0, 200);
    const mnozstvi = Number(o.mnozstvi ?? 1);
    const cena = Number(o.cena_kus ?? 0);
    if (!popis) continue;
    if (!Number.isFinite(mnozstvi) || mnozstvi <= 0 || mnozstvi > 999) throw new OfferError(`Neplatné množství u „${popis}"`);
    if (!Number.isFinite(cena) || cena < 0 || cena > 10_000_000) throw new OfferError(`Neplatná cena u „${popis}"`);
    items.push({ typ: o.typ === 'dil' ? 'dil' : 'prace', popis, mnozstvi: round2(mnozstvi), cena_kus: round2(cena) });
  }
  if (items.length > 40) throw new OfferError('Nabídka může mít nejvýš 40 položek');
  return items;
}

export const itemsTotal = (items: OfferItem[]) => round2(items.reduce((s, i) => s + i.mnozstvi * i.cena_kus, 0));

export function parseItems(json: string | null | undefined): OfferItem[] {
  try { return normalizeItems(JSON.parse(json || '[]')); } catch { return []; }
}

const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Kanonický obsah = přesně to, co zákazník schvaluje. Hash z něj je doklad. */
export function offerContentHash(o: Pick<Nabidka, 'zakazka_id' | 'verze' | 'polozky_json' | 'cena_celkem' | 'mena' | 'termin' | 'platnost_do' | 'poznamka'>): string {
  const canonical = JSON.stringify({
    zakazka: o.zakazka_id, verze: o.verze, polozky: parseItems(o.polozky_json), celkem: o.cena_celkem, mena: o.mena,
    termin: isoDay(o.termin), platnost_do: isoDay(o.platnost_do), poznamka: o.poznamka || '',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/** Konec dne platnosti (včetně) v čase serveru. */
export function isExpired(o: Pick<Nabidka, 'platnost_do'>, now = new Date()): boolean {
  if (!o.platnost_do) return false;
  const end = new Date(o.platnost_do);
  end.setHours(23, 59, 59, 999);
  return now > end;
}

// ── Podepsaný token pro rozhodnutí zákazníka (CSRF) ──────────────────────────

function secret(): string {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new OfferError('Server není nastaven (AUTH_SECRET)', 500);
  return s;
}

export function decisionToken(o: Pick<Nabidka, 'id' | 'verze' | 'obsah_hash'>): string {
  return crypto.createHmac('sha256', secret()).update(`offer:${o.id}:${o.verze}:${o.obsah_hash}`).digest('base64url');
}

export function verifyDecisionToken(o: Pick<Nabidka, 'id' | 'verze' | 'obsah_hash'>, token: unknown): boolean {
  if (typeof token !== 'string' || !token) return false;
  const a = Buffer.from(decisionToken(o));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ── Rate-limit (v paměti; Hub je jeden proces) ───────────────────────────────

const g = globalThis as unknown as { offerRate?: Map<string, number[]> };
const buckets: Map<string, number[]> = g.offerRate ?? (g.offerRate = new Map<string, number[]>());

/** true = povoleno. Klouzavé okno; staré záznamy se průběžně uklízí. */
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter(t => now - t < windowMs);
  if (hits.length >= max) { buckets.set(key, hits); return false; }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (!v.some(t => now - t < 3600_000)) buckets.delete(k);
  return true;
}

export { clientIp } from '@/lib/clientIp';

/** Požadavek z naší stránky (ne z cizího webu). Prohlížeče posílají Origin u POST vždy. */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (!origin) return site === 'same-origin';
  const hosts = [request.headers.get('x-forwarded-host'), request.headers.get('host')];
  const pub = publicBaseUrl();
  if (pub) { try { hosts.push(new URL(pub).host); } catch { /* neplatná adresa v .env */ } }
  try { const o = new URL(origin).host; return hosts.some(h => h && h === o); } catch { return false; }
}

/** Veřejná adresa Hubu pro odkazy zákazníkům (TRACK_PUBLIC_BASE_URL, jinak PUBLIC_MEDIA_BASE_URL). */
export function publicBaseUrl(): string | null {
  return (process.env.TRACK_PUBLIC_BASE_URL || process.env.PUBLIC_MEDIA_BASE_URL || '').replace(/\/$/, '') || null;
}

/** Adresa zákaznického sledování (stejná, jakou mají už rozeslané odkazy). */
export const trackBaseUrl = () => (process.env.TRACK_PUBLIC_BASE_URL || 'https://track.aurivon.cz').replace(/\/$/, '');

// ── Operace hodináře ─────────────────────────────────────────────────────────

export type OfferInput = { polozky: unknown; termin?: unknown; platnost_do?: unknown; poznamka?: unknown; mena?: unknown };

function parseDay(v: unknown, label: string): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new OfferError(`Neplatné datum: ${label}`);
  const d = new Date(`${s}T12:00:00`);
  if (Number.isNaN(d.getTime())) throw new OfferError(`Neplatné datum: ${label}`);
  return d;
}

function buildData(input: OfferInput) {
  const items = normalizeItems(input.polozky);
  const poznamka = typeof input.poznamka === 'string' ? input.poznamka.trim().slice(0, 1500) || null : null;
  return {
    polozky_json: JSON.stringify(items),
    cena_celkem: itemsTotal(items),
    mena: input.mena === 'EUR' ? 'EUR' : 'CZK',
    termin: parseDay(input.termin, 'termín'),
    platnost_do: parseDay(input.platnost_do, 'platnost'),
    poznamka,
  };
}

export async function listOffers(orderId: number) {
  return prisma.nabidka.findMany({ where: { zakazka_id: orderId }, orderBy: { verze: 'desc' } });
}

/**
 * Uloží koncept. Existuje-li koncept, přepíše ho; jinak založí novou verzi.
 * Odeslaná / schválená verze se tím nikdy nemění.
 */
export async function saveDraft(orderId: number, input: OfferInput): Promise<Nabidka> {
  const data = buildData(input);
  return prisma.$transaction(async (tx) => {
    const order = await tx.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new OfferError('Zakázka nenalezena', 404);
    const draft = await tx.nabidka.findFirst({ where: { zakazka_id: orderId, stav: 'KONCEPT' } });
    if (draft) return tx.nabidka.update({ where: { id: draft.id }, data });
    const last = await tx.nabidka.findFirst({ where: { zakazka_id: orderId }, orderBy: { verze: 'desc' }, select: { verze: true } });
    return tx.nabidka.create({ data: { ...data, zakazka_id: orderId, verze: (last?.verze ?? 0) + 1 } });
  });
}

/** Odeslání konceptu: zmrazí obsah, předchozí čekající verzi nahradí. */
export async function sendDraft(orderId: number, offerId: number): Promise<Nabidka> {
  const sent = await prisma.$transaction(async (tx) => {
    const draft = await tx.nabidka.findFirst({ where: { id: offerId, zakazka_id: orderId } });
    if (!draft) throw new OfferError('Nabídka nenalezena', 404);
    if (draft.stav !== 'KONCEPT') throw new OfferError('Odeslat jde jen koncept — tahle verze už odešla', 409);
    const items = parseItems(draft.polozky_json);
    if (!items.length) throw new OfferError('Nabídka nemá žádnou položku');
    if (draft.cena_celkem <= 0) throw new OfferError('Celková cena musí být větší než 0');
    if (draft.platnost_do && isExpired(draft)) throw new OfferError('Platnost nabídky je v minulosti');
    await tx.nabidka.updateMany({ where: { zakazka_id: orderId, stav: 'ODESLANO' }, data: { stav: 'NAHRAZENO' } });
    const order = await tx.zakazka.findUnique({ where: { id: orderId }, select: { trackingToken: true } });
    if (!order?.trackingToken) {
      await tx.zakazka.update({ where: { id: orderId }, data: { trackingToken: newTrackingToken() } });
    }
    const hash = offerContentHash(draft);
    const res = await tx.nabidka.updateMany({ where: { id: draft.id, stav: 'KONCEPT' }, data: { stav: 'ODESLANO', odeslano_kdy: new Date(), obsah_hash: hash } });
    if (res.count !== 1) throw new OfferError('Nabídku mezitím změnil jiný požadavek', 409);
    return tx.nabidka.findUniqueOrThrow({ where: { id: draft.id } });
  });
  await recordOrderEvent(orderId, 'OFFER_SENT', null, null, { offerId: sent.id, verze: sent.verze, celkem: sent.cena_celkem, hash: sent.obsah_hash });
  return sent;
}

/** Nový koncept jako kopie zvolené verze (cesta, jak „změnit" odeslanou / schválenou nabídku). */
export async function copyToDraft(orderId: number, offerId: number): Promise<Nabidka> {
  const src = await prisma.nabidka.findFirst({ where: { id: offerId, zakazka_id: orderId } });
  if (!src) throw new OfferError('Nabídka nenalezena', 404);
  // Rozepsaný koncept (třeba z jiného zařízení) se kopií nepřepíše.
  if (await prisma.nabidka.count({ where: { zakazka_id: orderId, stav: 'KONCEPT' } })) throw new OfferError('Koncept nové verze už existuje — upravte ho, nebo ho nejdřív smažte', 409);
  return saveDraft(orderId, {
    polozky: parseItems(src.polozky_json), termin: isoDay(src.termin), platnost_do: isoDay(src.platnost_do),
    poznamka: src.poznamka, mena: src.mena,
  });
}

/** Smazat jde jen koncept; odeslanou čekající verzi lze stáhnout (ZRUSENO) — zůstane v historii. */
export async function discardOffer(orderId: number, offerId: number): Promise<void> {
  const o = await prisma.nabidka.findFirst({ where: { id: offerId, zakazka_id: orderId } });
  if (!o) throw new OfferError('Nabídka nenalezena', 404);
  if (o.stav === 'KONCEPT') {
    // Podmíněně: mezitím odeslaná nabídka se smazat nesmí.
    const del = await prisma.nabidka.deleteMany({ where: { id: o.id, stav: 'KONCEPT' } });
    if (!del.count) throw new OfferError('Nabídka mezitím odešla — smazat už nejde, jen stáhnout', 409);
    return;
  }
  if (o.stav !== 'ODESLANO') throw new OfferError('Rozhodnutou nabídku nejde stáhnout — zůstává jako doklad', 409);
  const res = await prisma.nabidka.updateMany({ where: { id: o.id, stav: 'ODESLANO' }, data: { stav: 'ZRUSENO' } });
  if (res.count) await recordOrderEvent(orderId, 'OFFER_WITHDRAWN', null, null, { offerId: o.id, verze: o.verze });
}

export async function acknowledgeOffer(orderId: number, offerId: number): Promise<void> {
  await prisma.nabidka.updateMany({ where: { id: offerId, zakazka_id: orderId, videno_kdy: null }, data: { videno_kdy: new Date() } });
}

// ── Pohled a rozhodnutí zákazníka ────────────────────────────────────────────

/** Nabídka, kterou zákazník vidí: poslední odeslaná / rozhodnutá verze (koncepty a zrušené nikdy). */
export async function publicOffer(orderId: number) {
  const o = await prisma.nabidka.findFirst({
    where: { zakazka_id: orderId, stav: { in: ['ODESLANO', 'SCHVALENO', 'ODMITNUTO'] } },
    orderBy: { verze: 'desc' },
  });
  if (!o) return null;
  const expired = o.stav === 'ODESLANO' && isExpired(o);
  return {
    id: o.id, verze: o.verze, stav: o.stav as OfferState, expired,
    polozky: parseItems(o.polozky_json), celkem: o.cena_celkem, mena: o.mena,
    termin: isoDay(o.termin), platnost_do: isoDay(o.platnost_do), poznamka: o.poznamka,
    odeslano: o.odeslano_kdy, rozhodnuto: o.rozhodnuto_kdy, duvod: o.duvod_odmitnuti,
    hash: o.obsah_hash,
    decisionToken: o.stav === 'ODESLANO' && !expired ? decisionToken(o) : null,
  };
}

export type DecisionInput = { offerId: unknown; verze: unknown; hash: unknown; decisionToken: unknown; decision: unknown; duvod?: unknown };

export async function decideOffer(trackingToken: string, input: DecisionInput, meta: { ip: string; ua: string }) {
  const order = await prisma.zakazka.findUnique({ where: { trackingToken }, select: { id: true, stav: true } });
  if (!order) throw new OfferError('Zakázka nenalezena', 404);
  if (['Předáno', 'Odevzdáno', 'Prodano'].includes(normalizeOrderState(order.stav) ?? '')) throw new OfferError('Zakázka už je uzavřená — kontaktujte prosím ateliér', 409);
  const offerId = Number(input.offerId);
  const verze = Number(input.verze);
  if (!Number.isInteger(offerId) || !Number.isInteger(verze)) throw new OfferError('Neplatný požadavek');
  const decision = input.decision === 'approve' ? 'SCHVALENO' : input.decision === 'reject' ? 'ODMITNUTO' : null;
  if (!decision) throw new OfferError('Neplatné rozhodnutí');
  const duvod = typeof input.duvod === 'string' ? input.duvod.trim().slice(0, 1000) : '';
  if (decision === 'ODMITNUTO' && duvod.length < 3) throw new OfferError('Napište prosím krátce důvod odmítnutí');

  const o = await prisma.nabidka.findFirst({ where: { id: offerId, zakazka_id: order.id } });
  if (!o) throw new OfferError('Nabídka nenalezena', 404);
  if (o.stav === 'SCHVALENO' || o.stav === 'ODMITNUTO') {
    throw new OfferError(o.stav === decision ? 'Rozhodnutí už bylo zaznamenáno' : 'O této nabídce už bylo rozhodnuto', 409);
  }
  if (o.stav !== 'ODESLANO' || o.verze !== verze) throw new OfferError('Nabídka byla mezitím změněna — obnovte prosím stránku', 409);
  if (isExpired(o)) throw new OfferError('Platnost nabídky vypršela — kontaktujte prosím ateliér', 410);
  if (o.obsah_hash !== input.hash || o.obsah_hash !== offerContentHash(o) || !verifyDecisionToken(o, input.decisionToken)) {
    throw new OfferError('Nabídka byla mezitím změněna — obnovte prosím stránku', 409);
  }

  const now = new Date();
  const res = await prisma.nabidka.updateMany({
    where: { id: o.id, stav: 'ODESLANO', verze, obsah_hash: o.obsah_hash },
    data: {
      stav: decision, rozhodnuto_kdy: now, duvod_odmitnuti: decision === 'ODMITNUTO' ? duvod : null,
      doklad_ip: meta.ip, doklad_ua: meta.ua.slice(0, 400), videno_kdy: null,
    },
  });
  if (res.count !== 1) throw new OfferError('Rozhodnutí už bylo zaznamenáno', 409);
  await recordOrderEvent(order.id, decision === 'SCHVALENO' ? 'OFFER_APPROVED' : 'OFFER_REJECTED', null, null, {
    offerId: o.id, verze: o.verze, hash: o.obsah_hash, celkem: o.cena_celkem, ip: meta.ip, ua: meta.ua.slice(0, 200),
    at: now.toISOString(), ...(decision === 'ODMITNUTO' ? { duvod } : {}),
  });
  // Schválená nabídka = můžu začít opravovat (zakázka ve stavu příjmu / diagnostiky se posune sama).
  if (decision === 'SCHVALENO') {
    const { autoAdvance } = await import('@/lib/autoAdvance');
    await autoAdvance(order.id, 'Opravuje se', ['Přijato', 'Diagnostika'], 'NABIDKA_SCHVALENA', `verze ${o.verze}`);
  }
  return { stav: decision, rozhodnuto: now };
}

/** Schválená nabídka pro servisní protokol (poslední schválená verze). */
export async function approvedOffer(orderId: number) {
  return prisma.nabidka.findFirst({ where: { zakazka_id: orderId, stav: 'SCHVALENO' }, orderBy: { verze: 'desc' } });
}

/** Rozhodnutí zákazníků, která hodinář ještě nepotvrdil v liště (posledních 30 dní). */
export async function unseenDecisions() {
  return prisma.nabidka.findMany({
    where: { stav: { in: ['SCHVALENO', 'ODMITNUTO'] }, videno_kdy: null, rozhodnuto_kdy: { gte: new Date(Date.now() - 30 * 86400_000) } },
    include: { zakazka: { select: { id: true, znacka: true, model: true } } },
    orderBy: { rozhodnuto_kdy: 'desc' },
  });
}
