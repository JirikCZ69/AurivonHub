/**
 * Materiály pouzdra v zakázce (výběr v nové zakázce, návrhy v detailu).
 * Hodnota jde do Zakazka.material_pouzdra, AI ji píše do popisků („z pochromované mosazi").
 * Pochromovaná mosaz je nahoře — vintage hodinky (Pobeda, Prim…) jsou nejčastější práce ateliéru.
 */
export const CASE_MATERIALS: { value: string; label: string }[] = [
  { value: 'Pochromovaná mosaz', label: 'Pochromovaná mosaz' },
  { value: 'Ocel 316L', label: 'Ocel 316L' },
  { value: 'Ocel 904L', label: 'Ocel 904L' },
  { value: 'Žluté zlato 18K', label: 'Žluté zlato 18K' },
  { value: 'Bílé zlato 18K', label: 'Bílé zlato 18K' },
  { value: 'Růžové zlato 18K', label: 'Růžové zlato 18K' },
  { value: 'Platina 950', label: 'Platina 950' },
  { value: 'Bi-color (Ocel / Zlato)', label: 'Bi-color • Ocel a zlato' },
  { value: 'Titan Grade 5', label: 'Titan Grade 5' },
  { value: 'Titan Grade 2', label: 'Titan Grade 2' },
  { value: 'Keramika (Zirkonoxid)', label: 'Keramika' },
  { value: 'Karbon / Forged Carbon', label: 'Karbon' },
  { value: 'Bronz (CuSn8)', label: 'Bronz' },
  { value: 'Stříbro 925', label: 'Stříbro 925' },
  { value: 'Zlaceno / PVD', label: 'Zlaceno / PVD' },
  { value: 'Tantal', label: 'Tantal' },
  { value: 'Mosaz', label: 'Mosaz' },
];
