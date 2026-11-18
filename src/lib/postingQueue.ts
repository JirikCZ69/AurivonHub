/**
 * Fronta příspěvků: pevné sloty v týdnu (výchozí út / čt / ne v 19:00), nejvýš 1 příspěvek denně.
 * Schválený návrh dostane nejbližší volný slot, hodinář ho může posunout. Časy jsou v místním čase PC
 * (Hub běží na PC v dílně, stejné pásmo jako hodinář).
 */
import prisma from '@/lib/prisma';
import { getSetting, setSetting } from '@/lib/settings';

export type SlotConfig = { days: number[]; time: string }; // days: 0 = neděle … 6 = sobota (Date.getDay)
export const SLOTS_KEY = 'ig_sloty';
export const DEFAULT_SLOTS: SlotConfig = { days: [2, 4, 0], time: '19:00' };
const MIN_LEAD_MS = 30 * 60_000; // slot musí být aspoň 30 min dopředu (čas na kontrolu a nahrání)
const HORIZON_DAYS = 120;

export function parseSlots(raw: unknown): SlotConfig | null {
  const v = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  if (!v || typeof v !== 'object') return null;
  const o = v as { days?: unknown; time?: unknown };
  if (!Array.isArray(o.days) || typeof o.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.time)) return null;
  const days = [...new Set(o.days.map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!days.length) return null;
  return { days: days.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), time: o.time }; // pondělí první
}

export async function getSlots(): Promise<SlotConfig> {
  return parseSlots(await getSetting(SLOTS_KEY, '')) ?? DEFAULT_SLOTS;
}

export async function saveSlots(cfg: SlotConfig) {
  await setSetting(SLOTS_KEY, JSON.stringify(cfg));
}

/** Místní den jako klíč „RRRR-MM-DD“. */
export function dayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Dny, kdy už něco jde / šlo ven (naplánované, právě nahrávané, publikované). */
export async function occupiedDays(excludeAssetId?: number) {
  const from = new Date(Date.now() - 2 * 86400_000);
  const assets = await prisma.marketingAsset.findMany({
    where: {
      ...(excludeAssetId ? { id: { not: excludeAssetId } } : {}),
      OR: [
        { stav: { in: ['SCHEDULED', 'PUBLISHING'] }, schvaleno_kdy: { gte: from } },
        { stav: 'PUBLISHED', publikovano_kdy: { gte: from } },
      ],
    },
    select: { id: true, typ: true, stav: true, schvaleno_kdy: true, publikovano_kdy: true },
  });
  const map = new Map<string, { id: number; typ: string; at: string }[]>();
  for (const a of assets) {
    const at = a.stav === 'PUBLISHED' ? a.publikovano_kdy : a.schvaleno_kdy;
    if (!at) continue;
    const k = dayKey(at);
    map.set(k, [...(map.get(k) ?? []), { id: a.id, typ: a.typ, at: at.toISOString() }]);
  }
  return map;
}

/** Nejbližší volné sloty (nejvýš `n`), na dny bez jiného příspěvku. */
export async function nextFreeSlots(n = 4, excludeAssetId?: number): Promise<Date[]> {
  const cfg = await getSlots();
  const busy = await occupiedDays(excludeAssetId);
  const [hh, mm] = cfg.time.split(':').map(Number);
  const out: Date[] = [];
  const now = Date.now();
  const base = new Date();
  for (let i = 0; i <= HORIZON_DAYS && out.length < n; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, hh, mm, 0, 0);
    if (!cfg.days.includes(d.getDay())) continue;
    if (d.getTime() < now + MIN_LEAD_MS) continue;
    if (busy.has(dayKey(d))) continue;
    out.push(d);
  }
  return out;
}
