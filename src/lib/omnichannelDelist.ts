import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';

export interface DelistResult {
  orderId: number;
  ebayDelisted: boolean;
  chrono24Delisted: boolean;
  manualActionRequired: string[];
  details: string[];
}

/**
 * Ochrana proti dvojímu prodeji.
 *
 * Napojení na eBay Trading API (EndItem) ani Chrono24 API zatím neexistuje, a proto
 * tato funkce NIKDY netvrdí, že inzerát stáhla. Pro každou platformu, kde zakázka
 * má inzerát, vytvoří výrazné upozornění k ručnímu stažení a zapíše auditní událost.
 * Až bude API napojeno, nahradí se příslušná větev skutečným voláním.
 */
export async function delistWatchFromMarketplaces(orderId: number): Promise<DelistResult> {
  const result: DelistResult = { orderId, ebayDelisted: false, chrono24Delisted: false, manualActionRequired: [], details: [] };

  try {
    const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
    if (!order) {
      result.details.push('Zakázka nenalezena');
      return result;
    }

    const title = `${order.znacka} ${order.model || ''}`.trim();
    if (order.ebayItemId) result.manualActionRequired.push(`eBay #${order.ebayItemId}`);
    if (order.chrono24Id) result.manualActionRequired.push(`Chrono24 #${order.chrono24Id}`);

    if (result.manualActionRequired.length === 0) {
      result.details.push('Zakázka nemá žádný inzerát na eBay ani Chrono24.');
      return result;
    }

    await prisma.marketAlert.create({
      data: {
        type: 'warning',
        title: `Stáhnout inzerát: ${title}`,
        message: `Hodinky #${orderId} (${title}) jsou prodané. Ručně ukončete inzerát: ${result.manualActionRequired.join(', ')}. Automatický delist není napojen.`,
      },
    });

    await prisma.zakazka.update({ where: { id: orderId }, data: { listingStatus: 'SOLD_DELIST_PENDING' } });
    await recordOrderEvent(orderId, 'DELIST_MANUAL_REQUIRED', order.stav, 'Prodano', {
      ebayItemId: order.ebayItemId,
      chrono24Id: order.chrono24Id,
    });
    result.details.push(`Vytvořeno upozornění k ručnímu stažení: ${result.manualActionRequired.join(', ')}`);
  } catch (err) {
    console.error(`[DELIST] Failed for order #${orderId}:`, err);
    result.details.push(`Chyba: ${err instanceof Error ? err.message : String(err)}`);
  }

  return result;
}
