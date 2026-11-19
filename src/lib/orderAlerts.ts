/**
 * Upozornění k zakázkám pro lištu nahoře (vedle chyb publikace na IG):
 *  - OFFER_OK / OFFER_NO — zákazník schválil / odmítl nabídku na /track (dokud ho hodinář nepotvrdí),
 *  - DELIST — hodinky jsou prodané, ale inzerát na Aukru (bez API) nebo eBay (automatika selhala /
 *    ID zadané ručně) pořád visí → „Stáhni inzerát…" s odkazem, dokud to hodinář nepotvrdí,
 *  - EBAY_FAILED — vystavení na eBay selhalo (důvod od eBay).
 * Potvrzení (křížek) se ukládá do DB, takže zmizí na všech zařízeních.
 */
import prisma from '@/lib/prisma';
import { unseenDecisions } from '@/lib/offers';

export type OrderAlert = {
  key: string;
  kind: 'OFFER_OK' | 'OFFER_NO' | 'DELIST' | 'EBAY_FAILED';
  assetId: null;
  title: string;
  detail: string;
  retry: false;
  href: string;
  hrefLabel: string;
  ack?: { url: string; body: Record<string, unknown> };
};

const money = (n: number, mena: string) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena === 'EUR' ? '€' : 'Kč'}`;
const when = (d: Date | null) => (d ? d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

const watchOf = (z: { id: number; znacka: string | null; model: string | null }) => `#${z.id} ${[z.znacka, z.model].filter(Boolean).join(' ')}`;

async function listingAlerts(): Promise<OrderAlert[]> {
  const alerts: OrderAlert[] = [];
  const sold = await prisma.zakazka.findMany({
    where: { stav: 'Prodano', OR: [{ aukro_vystaveno: true }, { ebayItemId: { not: null } }] },
    select: { id: true, znacka: true, model: true, aukro_vystaveno: true, aukro_url: true, ebayItemId: true, ebay_stav: true, ebay_chyba: true },
  });
  for (const z of sold) {
    if (z.aukro_vystaveno) {
      alerts.push({
        key: `DA${z.id}`, kind: 'DELIST', assetId: null, retry: false,
        title: `Stáhni inzerát z Aukra · ${watchOf(z)} je prodané`,
        detail: 'Aukro nemá API — inzerát ukončete ručně a pak potvrďte křížkem.',
        href: z.aukro_url || 'https://aukro.cz/moje-aukro/prodavam', hrefLabel: 'Aukro',
        ack: { url: `/api/orders/${z.id}/aukro`, body: { action: 'delisted' } },
      });
    }
    if (z.ebayItemId) {
      alerts.push({
        key: `DE${z.id}-${z.ebayItemId}`, kind: 'DELIST', assetId: null, retry: false,
        title: `Stáhni inzerát z eBay · ${watchOf(z)} je prodané (listing ${z.ebayItemId})`,
        detail: z.ebay_chyba || (z.ebay_stav === 'PUBLISHED' ? 'Automatické stažení zatím neproběhlo.' : 'Inzerát nebyl vystaven přes Hub — ukončete ho ručně.'),
        href: `/orders/${z.id}`, hrefLabel: 'Zakázka',
        ack: { url: `/api/orders/${z.id}/ebay`, body: { action: 'manualEnded' } },
      });
    }
  }
  const failed = await prisma.zakazka.findMany({
    where: { ebay_stav: 'ERROR', stav: { not: 'Prodano' } },
    select: { id: true, znacka: true, model: true, ebay_chyba: true },
  });
  for (const z of failed) {
    alerts.push({
      key: `EF${z.id}-${(z.ebay_chyba || '').length}`, kind: 'EBAY_FAILED', assetId: null, retry: false,
      title: `Vystavení na eBay se nepovedlo · ${watchOf(z)}`,
      detail: z.ebay_chyba || 'eBay neuvedl důvod.',
      href: `/orders/${z.id}`, hrefLabel: 'Zakázka',
    });
  }
  return alerts;
}

export async function getOrderAlerts(): Promise<OrderAlert[]> {
  const [decisions, listings] = await Promise.all([unseenDecisions(), listingAlerts()]);
  return [...decisions.map((o): OrderAlert => {
    const watch = [o.zakazka.znacka, o.zakazka.model].filter(Boolean).join(' ');
    const ok = o.stav === 'SCHVALENO';
    return {
      key: `N${o.id}-${o.stav}`,
      kind: ok ? 'OFFER_OK' : 'OFFER_NO',
      assetId: null,
      retry: false,
      title: `Zákazník ${ok ? 'schválil' : 'odmítl'} nabídku v${o.verze} · #${o.zakazka_id} ${watch} · ${money(o.cena_celkem, o.mena)}`,
      detail: ok ? `Schváleno ${when(o.rozhodnuto_kdy)}. Můžete pokračovat v opravě.` : `Důvod: ${o.duvod_odmitnuti || '—'} (${when(o.rozhodnuto_kdy)})`,
      href: `/orders/${o.zakazka_id}`,
      hrefLabel: 'Zakázka',
      ack: { url: `/api/orders/${o.zakazka_id}/offer`, body: { action: 'ack', offerId: o.id } },
    };
  }), ...listings];
}
