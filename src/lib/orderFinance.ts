/** Peníze zakázky: jediné místo výpočtu pro detail zakázky, dashboard i Profit AI. Nic se neodhaduje. */
import { normalizeOrderState } from './orderStates';

type CostFields = {
  nakupni_cena?: number | null;
  naklady_ostatni?: number | null;
  dily?: { cena_kus_zapoctena: number | null; mnozstvi: number }[];
};
type SaleFields = { prodano_za?: number | null; prodano_mena?: string | null; prodano_kurz?: number | null; poplatky?: number | null };
type PriceFields = { cena_odhad?: number | null; cena_prace?: number | null };

/** Zaokrouhlení na haléře, ať se nesčítají chyby desetinných čísel. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const partsCost = (z: CostFields) => round2((z.dily ?? []).reduce((s, d) => s + (d.cena_kus_zapoctena ?? 0) * d.mnozstvi, 0));

export const totalCost = (z: CostFields) => round2((z.nakupni_cena ?? 0) + partsCost(z) + (z.naklady_ostatni ?? 0));

/** Čistý příjem z prodeje v Kč (po odečtení poplatků, eura kurzem ČNB), nebo null, když cena či kurz chybí. */
export function saleIncomeCzk(z: SaleFields): number | null {
  const rate = z.prodano_mena === 'EUR' ? z.prodano_kurz : 1;
  if (z.prodano_za == null || !rate) return null;
  return round2((z.prodano_za - (z.poplatky ?? 0)) * rate);
}

/** Cena domluvená se zákazníkem, jinak cena práce. */
export const servicePrice = (z: PriceFields) => z.cena_odhad ?? z.cena_prace ?? 0;

/**
 * Příjem uzavřené zakázky, nebo null, když ještě žádné peníze nejsou:
 * servis od stavu Hotovo, flip až po prodeji (hotové hodinky na poličce nejsou tržba).
 */
export function realizedIncome(z: SaleFields & PriceFields & { stav: string; typ_zakazky: string }): number | null {
  const state = normalizeOrderState(z.stav);
  if (state === 'Prodano') return saleIncomeCzk(z) ?? servicePrice(z);
  if (z.typ_zakazky === 'Flip') return null;
  return state === 'Hotovo' || state === 'Předáno' || state === 'Odevzdáno' ? servicePrice(z) : null;
}
