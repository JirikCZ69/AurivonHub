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
