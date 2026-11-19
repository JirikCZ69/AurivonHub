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
  _orderDetails?: { znacka?: string | null; model?: string | null },
  /** Automatický posun (lib/autoAdvance): proč se stav změnil — zobrazí se v historii zakázky. */
  meta?: Record<string, unknown>
) {
  // Workshop-first guarantee: This function NEVER throws to caller!
  try {
    // 1. Audit trail in SQLite
    await recordOrderEvent(orderId, 'STAV_ZMENA', previousState, newState, {
      previousState,
      newState,
      timestamp: new Date().toISOString(),
      ...(meta || {}),
    });

    // 2. Automatické návrhy pro IG: po dokončení (Hotovo / Na prodej) připraví Hub na pozadí
    //    reel z použitelných natáčení a carousel z fotek (lib/autoDrafts). Tady se jen zapíše požadavek —
    //    přepnutí stavu nikdy nečeká na střih ani na AI. Dřívější prázdné „zástupné" karty se už nezakládají.
    const target = normalizeOrderState(newState);
    const wasDone = ['Hotovo', 'Na prodej'].includes(normalizeOrderState(previousState) ?? '');
    // Hotovo → Na prodej je pořád stejná hotová práce — návrhy už vznikly, podruhé se nezakládají.
    if ((target === 'Hotovo' || target === 'Na prodej') && !wasDone) {
      await recordOrderEvent(orderId, 'AUTO_DRAFTS_REQUESTED', previousState, newState, { trigger: target });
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
      ...(meta ? { auto: meta.auto, popis: meta.popis } : {}),
    });

  } catch (err) {
    console.error('[TRIGGER] State transition trigger failed gracefully:', err);
  }
}
