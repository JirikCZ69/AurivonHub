/**
 * Jediný zdroj pravdy pro stavy zakázky (primární FSM dílny).
 *
 * Hodnoty v DB jsou přesně tyto řetězce. Historické varianty (Prijato, Příjem, Servis,
 * Prodáno, Dokončeno…) se na vstupu API normalizují, takže se už nikdy neuloží.
 */
import type { OrderStatus } from '@/types/domain';

export const ORDER_STATES: readonly OrderStatus[] = [
  'Přijato',
  'Diagnostika',
  'Opravuje se',
  'Seřizování',
  'Hotovo',
  'Na prodej',
  'Prodano',
  'Předáno',
  'Odevzdáno',
] as const;

/** Popisky pro UI (DB hodnota „Prodano" je historicky bez diakritiky). */
export const ORDER_STATE_LABEL: Record<OrderStatus, string> = {
  'Přijato': 'Přijato',
  'Diagnostika': 'Diagnostika',
  'Opravuje se': 'Opravuje se',
  'Seřizování': 'Seřizování',
  'Hotovo': 'Hotovo',
  'Na prodej': 'Na prodej',
  'Prodano': 'Prodáno',
  'Předáno': 'Předáno',
  'Predano': 'Předáno',
  'Odevzdáno': 'Předáno',
  'Odevzdano': 'Předáno',
};

/** Krok v klientském stepperu (1–5). Typ hlídá, aby žádný stav nechyběl. */
export const TRACK_STEP: Record<OrderStatus, number> = {
  'Přijato': 1,
  'Diagnostika': 2,
  'Opravuje se': 3,
  'Seřizování': 4,
  'Hotovo': 5,
  'Na prodej': 5,
  'Prodano': 5,
  'Předáno': 5,
  'Predano': 5,
  'Odevzdáno': 5,
  'Odevzdano': 5,
};

const ALIASES: Record<string, OrderStatus> = {
  'prijato': 'Přijato', 'přijato': 'Přijato', 'příjem': 'Přijato', 'prijem': 'Přijato',
  'diagnostika': 'Diagnostika',
  // „Čeká na díly“ byl sloučen do „Opravuje se“ (2026-11-19).
  'čeká na díly': 'Opravuje se', 'ceka na dily': 'Opravuje se',
  'opravuje se': 'Opravuje se', 'servis': 'Opravuje se', 'v servisu': 'Opravuje se',
  'seřizování': 'Seřizování', 'serizovani': 'Seřizování', 'testování': 'Seřizování',
  'hotovo': 'Hotovo', 'dokončeno': 'Hotovo', 'dokonceno': 'Hotovo',
  'na prodej': 'Na prodej',
  'prodano': 'Prodano', 'prodáno': 'Prodano',
  'předáno': 'Předáno', 'predano': 'Předáno',
  'odevzdáno': 'Předáno', 'odevzdano': 'Předáno',
};

/** Vrátí kanonický stav, nebo null pokud hodnota neodpovídá žádnému známému stavu. */
export function normalizeOrderState(value: unknown): OrderStatus | null {
  if (typeof value !== 'string') return null;
  return ALIASES[value.trim().toLowerCase()] ?? null;
}

export const isSoldState = (s: string | null | undefined) => normalizeOrderState(s) === 'Prodano';
export const isForSaleState = (s: string | null | undefined) => normalizeOrderState(s) === 'Na prodej';
export const isCompletedState = (s: string | null | undefined) => {
  const norm = normalizeOrderState(s);
  return norm === 'Hotovo' || norm === 'Předáno' || norm === 'Odevzdáno';
};

/** Stavy, ve kterých zakázka už neleží na ponku. */
export const CLOSED_STATES: OrderStatus[] = ['Hotovo', 'Prodano', 'Předáno', 'Odevzdáno'];

/**
 * Pravidla přechodů. Dílna je záměrně volná (hodinář se může vracet mezi fázemi),
 * hlídáme jen přechody, které mají obchodní dopad:
 * - „Prodáno" jen z „Na prodej" (spouští delist a uzamčení marže),
 * - z „Prodáno" už zpět nelze (prodané hodinky nejdou znovu do servisu stejnou zakázkou).
 */
export function canTransition(from: string | null | undefined, to: OrderStatus): { ok: true } | { ok: false; reason: string } {
  const current = normalizeOrderState(from);
  if (current === to) return { ok: true };
  if (current === 'Prodano') {
    return { ok: false, reason: 'Prodanou zakázku nelze vrátit do jiného stavu.' };
  }
  if (to === 'Prodano' && current !== 'Na prodej') {
    return { ok: false, reason: 'Stav „Prodáno" lze nastavit pouze ze stavu „Na prodej".' };
  }
  return { ok: true };
}
