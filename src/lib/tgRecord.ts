/** Měření z timegrapheru v šesti polohách: odchylka, amplituda, beat error. */
export type TgRecord = Record<string, { d: string; a: string; b: string }>;
export const TG_POSITIONS = ['DU', 'DD', 'CL', 'CR', 'CU', 'CD'] as const;
export const emptyTg = (): TgRecord => Object.fromEntries(TG_POSITIONS.map(p => [p, { d: '', a: '', b: '' }]));
export const parseTg = (raw: unknown): TgRecord => {
  const base = emptyTg();
  if (typeof raw !== 'string' || !raw) return base;
  try {
    const parsed = JSON.parse(raw);
    for (const p of TG_POSITIONS) {
      const v = parsed?.[p];
      if (v) base[p] = { d: String(v.d ?? ''), a: String(v.a ?? ''), b: String(v.b ?? '') };
    }
  } catch { /* poškozený JSON → prázdné měření */ }
  return base;
};
export const hasMeasurement = (rec: TgRecord) =>
  Object.values(rec).some(p => p.d.trim() !== '' || p.a.trim() !== '' || p.b.trim() !== '');

export type TgEntry = { d: string; a: string; b: string };
export type TgPosition = typeof TG_POSITIONS[number];

// Starší / alternativní názvy → stejná poloha (ať se jedna poloha neuloží dvakrát pod jiným klíčem).
export const TG_ALIASES: Record<string, string> = { CH: 'DU', CB: 'DD', H9: 'CL', H3: 'CR', H12: 'CU', H6: 'CD' };

/** Kanonický klíč polohy (DU, DD, CL, CR, CU, CD); neznámý klíč jen převede na velká písmena. */
export const canonTgPosition = (k: string): string => TG_ALIASES[k.toUpperCase()] ?? k.toUpperCase();

type RawEntry = { d?: unknown; a?: unknown; b?: unknown } | null | undefined;
const entryOf = (v: { d?: unknown; a?: unknown; b?: unknown }): TgEntry => ({ d: String(v.d ?? ''), a: String(v.a ?? ''), b: String(v.b ?? '') });

/** Příchozí polohy (už ověřené schématem) → kanonické klíče, hodnoty jako text. Prázdné položky (null) vypadnou. */
export function canonicalizeTgPositions(data: Record<string, RawEntry>): Record<string, TgEntry> {
  const out: Record<string, TgEntry> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!v) continue;
    out[canonTgPosition(k)] = entryOf(v);
  }
  return out;
}

/** Hodnoty ve tvaru, jaký ukládá AurivonTG: chod „+3.1", amplituda „271", chyba úderu „0.40"; chybějící = "". */
export function formatTgEntry(rate: number | null, amplitude: number | null, beatError: number | null): TgEntry {
  return {
    d: rate == null ? '' : `${rate >= 0 ? '+' : ''}${rate.toFixed(1)}`,
    a: amplitude == null ? '' : String(Math.round(amplitude)),
    b: beatError == null ? '' : beatError.toFixed(2),
  };
}

/**
 * Sloučí nové polohy s uloženými (JSON text ze zakázky): ostatní polohy zůstanou, poslané se přepíšou.
 * Starý alias nepřepíše vyplněný kanonický klíč.
 */
export function mergeTgPositions(prevRaw: string | null | undefined, incoming: Record<string, TgEntry>): Record<string, TgEntry> {
  let prev: unknown = null;
  if (prevRaw) { try { prev = JSON.parse(prevRaw); } catch { prev = null; } }
  const base: Record<string, TgEntry> = {};
  for (const [k, v] of Object.entries((prev ?? {}) as Record<string, RawEntry>)) {
    if (!v || typeof v !== 'object') continue;
    const key = canonTgPosition(k);
    const entry = entryOf(v);
    if (!base[key] || (!base[key].d && !base[key].a && !base[key].b)) base[key] = entry;
  }
  return { ...base, ...incoming };
}
