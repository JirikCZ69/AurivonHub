import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';

export interface DelistResult {
  orderId: number;
  ebayDelisted: boolean;
  manualActionRequired: string[];
  details: string[];
}

/**
 * Ochrana proti dvojímu prodeji — volá se při přechodu zakázky na „Prodáno".
 *
 *  - eBay vystavený přes Hub (ebay_offer_id + PUBLISHED): skutečné stažení přes Inventory API (withdrawOffer).
 *    Když se nepovede (nebo ID bylo zadané ručně), zůstane připomínka v liště „Stáhni inzerát z eBay".
 *  - Aukro (bez API): připomínka v liště „Stáhni inzerát z Aukra" s odkazem, dokud ji hodinář nepotvrdí
 *    (viz orderAlerts.ts — počítá se z aukro_vystaveno / aukro_stazeno_kdy).
 * Nikdy netvrdí, že inzerát stáhla, pokud to platforma nepotvrdila.
 */
export async function delistWatchFromMarketplaces(orderId: number): Promise<DelistResult> {
  const result: DelistResult = { orderId, ebayDelisted: false, manualActionRequired: [], details: [] };

  try {
    const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
    if (!order) {
      result.details.push('Zakázka nenalezena');
      return result;
    }

    if (order.ebay_offer_id && order.ebay_stav === 'PUBLISHED') {
      const { withdrawFromEbay } = await import('@/lib/ebay');
      result.ebayDelisted = await withdrawFromEbay(orderId);
      result.details.push(result.ebayDelisted ? `eBay inzerát ${order.ebayItemId} stažen.` : 'eBay inzerát se nepodařilo stáhnout automaticky.');
    }
    if (!result.ebayDelisted && order.ebayItemId) result.manualActionRequired.push(`eBay #${order.ebayItemId}`);
    if (order.aukro_vystaveno && !order.aukro_stazeno_kdy) result.manualActionRequired.push('Aukro');

    if (result.manualActionRequired.length) {
      await prisma.zakazka.update({ where: { id: orderId }, data: { listingStatus: 'SOLD_DELIST_PENDING' } });
      result.details.push(`Ručně stáhnout: ${result.manualActionRequired.join(', ')} (připomínka v liště).`);
    } else if (!result.ebayDelisted) {
      result.details.push('Zakázka nemá žádný inzerát na eBay ani na Aukru.');
    }

    await recordOrderEvent(orderId, result.manualActionRequired.length ? 'DELIST_MANUAL_REQUIRED' : 'DELIST_DONE', order.stav, 'Prodano', {
      ebayItemId: order.ebayItemId, ebayDelisted: result.ebayDelisted, aukro: order.aukro_vystaveno, manual: result.manualActionRequired,
    });
  } catch (err) {
    console.error(`[DELIST] Failed for order #${orderId}:`, err);
    result.details.push(`Chyba: ${err instanceof Error ? err.message : String(err)}`);
  }

  return result;
}
