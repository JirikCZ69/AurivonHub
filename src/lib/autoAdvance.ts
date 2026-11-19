/**
 * Automatické posouvání stavu zakázky podle toho, co se v dílně skutečně stalo — ať hodinář nemusí
 * stav překlikávat ručně. Pravidla:
 *  - posouvá se jen DOPŘEDU a jen z vyjmenovaných stavů (ruční návrat zpět se nikdy nepřepíše),
 *  - nikdy automaticky na Hotovo / Na prodej / Prodáno (ty mají obchodní dopad — protokol, web, eBay),
 *  - zápis je podmíněný (updateMany se stavem ve where), takže souběh s ručním uložením nic nerozbije,
 *  - nikdy nevyhazuje chybu volajícímu (dílna se kvůli automatice nesmí zastavit).
 */
import prisma from '@/lib/prisma';
import { handleStateTransitionTriggers } from '@/lib/orderEvents';
import type { OrderStatus } from '@/types/domain';

export type AutoReason = 'TG_VSTUP' | 'TG_VYSTUP' | 'NABIDKA_SCHVALENA' | 'NATACENI';

export const AUTO_REASON_LABEL: Record<AutoReason, string> = {
  TG_VSTUP: 'vstupní měření z TG',
  TG_VYSTUP: 'měření po servisu z TG',
  NABIDKA_SCHVALENA: 'zákazník schválil nabídku',
  NATACENI: 'natáčení ve Studiu',
};

/** Vrátí nový stav, nebo null když se nic neměnilo. */
export async function autoAdvance(orderId: number, to: OrderStatus, from: OrderStatus[], reason: AutoReason, detail?: string): Promise<OrderStatus | null> {
  try {
    const current = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { stav: true } });
    if (!current || !from.includes(current.stav as OrderStatus)) return null;
    const res = await prisma.zakazka.updateMany({ where: { id: orderId, stav: current.stav }, data: { stav: to } });
    if (res.count !== 1) return null;
    await handleStateTransitionTriggers(orderId, current.stav, to, undefined, { auto: reason, popis: AUTO_REASON_LABEL[reason], ...(detail ? { detail } : {}) });
    return to;
  } catch (err) {
    console.warn('[AUTO] Automatický posun stavu selhal (neblokující):', err);
    return null;
  }
}

/** Natáčení ve Studiu podle názvu → fáze dílny. „Příjem" a „Hotové hodinky" stav nemění. */
export function stateFromRecordingName(nazev: string | null | undefined): OrderStatus | null {
  const n = (nazev || '').toLowerCase();
  if (/regul|seřiz|seriz/.test(n)) return 'Seřizování';
  if (/demont|rozebír|rozebir|čišt|cist|olej|mazán|montáž|montaz|sklád|sklad/.test(n)) return 'Opravuje se';
  return null;
}
