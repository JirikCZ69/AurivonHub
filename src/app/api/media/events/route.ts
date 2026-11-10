import { NextRequest } from 'next/server';
import { orderEventEmitter } from '@/lib/orderEvents';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      // 1. Initial connection greeting
      controller.enqueue(
        encoder.encode(`event: connected\ndata: ${JSON.stringify({ status: 'connected', time: new Date().toISOString() })}\n\n`)
      );

      // 2. Handlers for event subscriptions
      const handleOrderEvent = (data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: order_event\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream might be closed
        }
      };

      const handleStateTransition = (data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: state_transition\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream might be closed
        }
      };

      const handleRenderProgress = (data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: render_progress\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream might be closed
        }
      };

      orderEventEmitter.on('order_event', handleOrderEvent);
      orderEventEmitter.on('state_transition', handleStateTransition);
      orderEventEmitter.on('render_progress', handleRenderProgress);

      // 3. Heartbeat every 20 seconds to keep connection open across firewalls/proxies
      const heartbeatInterval = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          clearInterval(heartbeatInterval);
        }
      }, 20000);

      // 4. Abort & cleanup on client disconnect
      request.signal.addEventListener('abort', () => {
        clearInterval(heartbeatInterval);
        orderEventEmitter.off('order_event', handleOrderEvent);
        orderEventEmitter.off('state_transition', handleStateTransition);
        orderEventEmitter.off('render_progress', handleRenderProgress);
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
