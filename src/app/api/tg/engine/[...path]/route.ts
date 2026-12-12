import { NextResponse } from 'next/server';
import { AGENT_KEY_HEADER } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Proxy na měřicí jádro timegrapheru (tg-engine, jen 127.0.0.1:8302; kontrakt v tg-engine/API.md).
 * Prohlížeč mluví jen s Hubem (přihlášení hlídá proxy.ts); jádru se prokazujeme agent klíčem.
 * Projdou jen cesty z kontraktu — nic jiného se k jádru nedostane.
 */
const ENGINE = 'http://127.0.0.1:8302';
const MAX_BODY = 16 * 1024;
const WAV = /^[0-9A-Za-z_.-]+\.wav$/;
const OFFLINE = {
  error: 'Měřicí jádro neběží',
  hint: 'Spusť na tomto PC měřicí jádro (tg-engine) — poslouchá na 127.0.0.1:8302. Stránka se připojí sama, jakmile naběhne.',
};

type Method = 'GET' | 'POST' | 'DELETE';
type Kind = 'json' | 'stream' | 'wav';

/** Povolená cesta → typ odpovědi; null = nepovoleno. */
function route(method: Method, seg: string[]): { path: string; kind: Kind; timeoutMs: number } | null {
  const p = seg.join('/');
  if (seg.some(s => s === '' || s === '.' || s === '..')) return null;
  if (method === 'GET') {
    if (p === 'status' || p === 'recordings') return { path: p, kind: 'json', timeoutMs: 8_000 };
    if (p === 'stream') return { path: p, kind: 'stream', timeoutMs: 0 };
    if (seg.length === 2 && seg[0] === 'recordings' && WAV.test(seg[1]) && !seg[1].startsWith('.')) return { path: p, kind: 'wav', timeoutMs: 30_000 };
    return null;
  }
  if (method === 'POST') {
    if (['start', 'stop', 'reset', 'settings', 'capture', 'capture/cancel', 'record/start', 'record/stop'].includes(p)) return { path: p, kind: 'json', timeoutMs: 15_000 };
    if (seg.length === 3 && seg[0] === 'recordings' && WAV.test(seg[1]) && !seg[1].startsWith('.') && seg[2] === 'analyze') return { path: p, kind: 'json', timeoutMs: 120_000 };
    return null;
  }
  if (method === 'DELETE' && seg.length === 2 && seg[0] === 'recordings' && WAV.test(seg[1]) && !seg[1].startsWith('.')) return { path: p, kind: 'json', timeoutMs: 8_000 };
  return null;
}

const noStore = { 'Cache-Control': 'no-store' };

async function handle(request: Request, params: Promise<{ path: string[] }>, method: Method) {
  const seg = (await params).path ?? [];
  const target = route(method, seg);
  if (!target) return NextResponse.json({ error: 'Neznámá cesta měřicího jádra' }, { status: 404, headers: noStore });

  const key = process.env.HUB_AGENT_KEY;
  if (!key) return NextResponse.json({ error: 'Měřicí jádro nejde použít', hint: 'V .env.local Hubu chybí HUB_AGENT_KEY.' }, { status: 503, headers: noStore });

  const headers: Record<string, string> = { [AGENT_KEY_HEADER]: key, Accept: target.kind === 'stream' ? 'text/event-stream' : target.kind === 'wav' ? 'audio/wav' : 'application/json' };
  let body: string | undefined;
  if (method === 'POST') {
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_BODY) return NextResponse.json({ error: 'Příliš velký požadavek' }, { status: 413, headers: noStore });
    const text = await request.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY) return NextResponse.json({ error: 'Příliš velký požadavek' }, { status: 413, headers: noStore });
    if (text.trim()) {
      try { JSON.parse(text); } catch { return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400, headers: noStore }); }
      body = text;
    } else body = '{}';
    headers['Content-Type'] = 'application/json';
  }
  const range = target.kind === 'wav' ? request.headers.get('range') : null;
  if (range && /^bytes=\d*-\d*$/.test(range)) headers.Range = range;

  // Stream končí, až se odpojí prohlížeč (request.signal) nebo Next zruší čtení odpovědi (cancel níže);
  // ostatní mají časový limit.
  const upstreamAbort = new AbortController();
  const signal = target.kind === 'stream'
    ? AbortSignal.any([request.signal, upstreamAbort.signal])
    : AbortSignal.any([request.signal, AbortSignal.timeout(target.timeoutMs)]);

  let upstream: Response;
  try {
    upstream = await fetch(`${ENGINE}/${target.path}`, { method, headers, body, signal, cache: 'no-store', redirect: 'manual' });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return NextResponse.json({ error: 'Měřicí jádro neodpovídá', hint: 'Zkus to za chvíli znovu; když to trvá, restartuj tg-engine.' }, { status: 504, headers: noStore });
    }
    return NextResponse.json(OFFLINE, { status: 503, headers: noStore });
  }

  if (target.kind === 'stream' && upstream.ok && upstream.body) {
    // Jádro posílá SSE bez Content-Length s `Connection: close` po kouscích — každý kousek hned dál, nic se
    // nebufferuje. Při odpojení prohlížeče se zruší i čtení z jádra (jinak by jádro drželo odběratele a mikrofon).
    const reader = upstream.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch {
          try { controller.close(); } catch { /* už zavřeno */ }
        }
      },
      cancel() {
        upstreamAbort.abort();
        reader.cancel().catch(() => null);
      },
    });
    request.signal.addEventListener('abort', () => { upstreamAbort.abort(); reader.cancel().catch(() => null); }, { once: true });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
    });
  }

  if (target.kind === 'wav' && upstream.ok && upstream.body) {
    const out: Record<string, string> = { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Accept-Ranges': upstream.headers.get('accept-ranges') || 'none' };
    for (const h of ['content-length', 'content-range']) { const v = upstream.headers.get(h); if (v) out[h] = v; }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }

  // JSON (i chyby jádra — ty jsou česky ve tvaru { error })
  const text = await upstream.text().catch(() => '');
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (json === null && !upstream.ok) json = { error: `Měřicí jádro vrátilo chybu ${upstream.status}` };
  if (json === null) json = {};
  const status = upstream.status >= 200 && upstream.status < 600 ? upstream.status : 502;
  return NextResponse.json(json, { status: status === 204 ? 200 : status, headers: noStore });
}

type Ctx = { params: Promise<{ path: string[] }> };
export async function GET(request: Request, { params }: Ctx) { return handle(request, params, 'GET'); }
export async function POST(request: Request, { params }: Ctx) { return handle(request, params, 'POST'); }
export async function DELETE(request: Request, { params }: Ctx) { return handle(request, params, 'DELETE'); }
