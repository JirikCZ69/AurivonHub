import prisma from '@/lib/prisma';
import EventEmitter from 'events';
import { normalizeOrderState } from '@/lib/orderStates';

// Global singleton event emitter for Hub SSE / WebSockets
const globalForEvents = globalThis as unknown as { orderEventEmitter?: EventEmitter };
export const orderEventEmitter = globalForEvents.orderEventEmitter || new EventEmitter();
if (process.env.NODE_ENV !== 'production') globalForEvents.orderEventEmitter = orderEventEmitter;

// Set maximum listeners to avoid memory leak warnings
orderEventEmitter.setMaxListeners(100);

export async function recordOrderEvent(
  orderId: number,
  type: string,
  fromState?: string | null,
  toState?: string | null,
  payload?: unknown
) {
  try {
    const event = await prisma.orderEvent.create({
      data: {
        zakazka_id: orderId,
        typ: type,
        z_stavu: fromState || null,
        do_stavu: toState || null,
        payload: payload ? JSON.stringify(payload) : null,
      },
    });

    // Emit event for real-time SSE listeners
    orderEventEmitter.emit('order_event', {
      orderId,
      type,
      fromState,
      toState,
      payload,
      timestamp: new Date().toISOString(),
    });

    return event;
  } catch (err) {
    console.error('[EVENT] Failed to record order event (non-blocking):', err);
    return null;
  }
}

export async function handleStateTransitionTriggers(
  orderId: number,
  previousState: string,
  newState: string,
  orderDetails?: { znacka?: string | null; model?: string | null }
) {
  // Workshop-first guarantee: This function NEVER throws to caller!
  try {
    // 1. Audit trail in SQLite
    await recordOrderEvent(orderId, 'STAV_ZMENA', previousState, newState, {
      previousState,
      newState,
      timestamp: new Date().toISOString(),
    });

    // 2. Automated Marketing Assets Queue
    // Návrhy popisků obsahují jen fakta ze zakázky; tvrzení o kvalitě chodu apod. si hodinář
    // doplní sám (nebo přes „Příkaz pro AI"). Každá fáze má nejvýše jeden aktivní podklad —
    // opakované přepnutí stavu nesmí zakládat duplicitní karty.
    const brand = orderDetails?.znacka || 'Hodinky';
    const model = orderDetails?.model || '';
    const title = `${brand} ${model}`.trim();
    const tag = `#${brand.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()}`;

    const ensureAsset = async (faze: string, typ: string, titulek: string, hashtagy: string) => {
      const existing = await prisma.marketingAsset.findFirst({
        where: { zakazka_id: orderId, faze, typ, stav: { notIn: ['REJECTED', 'FAILED'] } },
        select: { id: true },
      });
      if (existing) return;
      await prisma.marketingAsset.create({
        data: { zakazka_id: orderId, faze, typ, stav: 'PENDING', titulek, hashtagy },
      });
    };

    const target = normalizeOrderState(newState);
    try {
      if (target === 'Opravuje se') {
        await ensureAsset('SERVIS', 'REEL',
          `Právě na ponku: ${title}.`,
          `${tag} #watchmaker #horology #watchrepair #aurivon`);
      } else if (target === 'Hotovo') {
        await ensureAsset('HOTOVO', 'REEL',
          `Servis dokončen: ${title}.`,
          `${tag} #watchrestoration #watchmaker #aurivon`);
      } else if (target === 'Na prodej') {
        await ensureAsset('FLIP', 'CAROUSEL',
          `Nově v nabídce ateliéru: ${title}. Odkaz na e-shop v biu.`,
          `${tag} #watchforsale #vintagewatch #aurivon`);
      }
    } catch (e) {
      console.warn('[ASSET] Non-blocking asset queue error:', e);
    }

    if (target === 'Prodano') {
      // Omnichannel De-listing Guardian
      const { delistWatchFromMarketplaces } = await import('@/lib/omnichannelDelist');
      delistWatchFromMarketplaces(orderId).catch((delistErr) => {
        console.warn('[DELIST] Non-blocking delist warning:', delistErr);
      });
    }

    // 3. Broadcast SSE notification
    orderEventEmitter.emit('state_transition', {
      orderId,
      fromState: previousState,
      toState: newState,
      timestamp: new Date().toISOString(),
    });

  } catch (err) {
    console.error('[TRIGGER] State transition trigger failed gracefully:', err);
  }
}
