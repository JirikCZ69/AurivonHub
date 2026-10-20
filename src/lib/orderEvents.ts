import prisma from '@/lib/prisma';
import EventEmitter from 'events';

// Global singleton event emitter for Hub SSE / WebSockets
const globalForEvents = globalThis as unknown as { orderEventEmitter?: EventEmitter };
export const orderEventEmitter = globalForEvents.orderEventEmitter || new EventEmitter();
if (process.env.NODE_ENV !== 'production') globalForEvents.orderEventEmitter = orderEventEmitter;

// Set maximum listeners to avoid memory leak warnings
orderEventEmitter.setMaxListeners(100);

export type AtelierState = 
  | 'Příjem'
  | 'Diagnostika'
  | 'Čeká na díly'
  | 'Servis'
  | 'Seřizování'
  | 'Hotovo'
  | 'Předáno'
  | 'Na prodej'
  | 'Prodáno'
  | 'Stornováno';

export async function recordOrderEvent(
  orderId: number,
  type: string,
  fromState?: string | null,
  toState?: string | null,
  payload?: any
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
  orderDetails?: any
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
    const brand = orderDetails?.znacka || 'Hodinky';
    const model = orderDetails?.model || '';
    const title = `${brand} ${model}`.trim();

    if (newState === 'Opravuje se' || newState === 'Servis' || newState === 'V servisu') {
      // Queue Behind-The-Scenes restoration reel
      await prisma.marketingAsset.create({
        data: {
          zakazka_id: orderId,
          faze: 'SERVIS',
          typ: 'REEL',
          stav: 'PENDING',
          titulek: `Právě na ponku: Kompletní rozborka a servis ${title}. Každý detail vyčištěn ultrazvukem a promazán podle švýcarských specifikací. #watchmaking #restoration #aurivon`,
          hashtagy: '#watchmaker #horology #watchrepair #asmr #aurivon',
        },
      }).catch((e) => console.warn('[ASSET] Non-blocking asset queue error:', e));
    } else if (newState === 'Hotovo' || newState === 'Dokončeno') {
      // Completed showcase asset with Timegrapher certificate
      await prisma.marketingAsset.create({
        data: {
          zakazka_id: orderId,
          faze: 'HOTOVO',
          typ: 'REEL',
          stav: 'PENDING',
          titulek: `Restaurování dokončeno: ${title} běží s přesností chronometru a pouzdro má zpět svůj původní zrcadlový lesk. Připraveno pro majitele. #aurivon #craftsmanship`,
          hashtagy: '#watchrestoration #swissmade #luxurywatch #aurivonatelier',
        },
      }).catch((e) => console.warn('[ASSET] Non-blocking hotovo asset error:', e));
    } else if (newState === 'Na prodej') {
      // E-shop Flip Carousel & Listing
      await prisma.marketingAsset.create({
        data: {
          zakazka_id: orderId,
          faze: 'FLIP',
          typ: 'CAROUSEL',
          stav: 'READY_FOR_REVIEW',
          titulek: `Do naší kurátorské sbírky přibyly tyto jedinečné ${title}. Kompletní servisní protokol a záruka 12 měsíců. Odkaz na e-shop v biu.`,
          hashtagy: '#watchforsale #vintagehorology #curatedwatches #aurivon',
        },
      }).catch((e) => console.warn('[ASSET] Non-blocking flip asset error:', e));
    } else if (newState === 'Prodáno' || newState === 'Prodano') {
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
