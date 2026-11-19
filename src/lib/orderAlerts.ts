/**
 * Upozornění k zakázkám pro lištu nahoře (vedle chyb publikace na IG):
 *  - OFFER_OK / OFFER_NO — zákazník schválil / odmítl nabídku na /track (dokud ho hodinář nepotvrdí).
 * Potvrzení (křížek) se ukládá do DB, takže zmizí na všech zařízeních.
 */
import { unseenDecisions } from '@/lib/offers';

export type OrderAlert = {
  key: string;
  kind: 'OFFER_OK' | 'OFFER_NO';
  assetId: null;
  title: string;
  detail: string;
  retry: false;
  href: string;
  hrefLabel: string;
  ack: { url: string; body: Record<string, unknown> };
};

const money = (n: number, mena: string) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena === 'EUR' ? '€' : 'Kč'}`;
const when = (d: Date | null) => (d ? d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export async function getOrderAlerts(): Promise<OrderAlert[]> {
  const decisions = await unseenDecisions();
  return decisions.map((o) => {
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
  });
}
