import { NextRequest, NextResponse } from 'next/server';
import { isRequestAuthorized } from '@/lib/auth';
import { appendChunk, CHUNK_BYTES, uploadStatus } from '@/lib/recordings';
import { UploadError } from '@/lib/uploads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Routa je mimo proxy (viz src/proxy.ts), přihlášení se ověřuje tady.
const ID = /^[0-9a-f]{32}$/;

/**
 * JSON s pevnou délkou místo chunked odpovědi: Safari na iPhonu po velkém PUT dostal hlavičky
 * i data, ale XHR zůstal v readyState 3 a čekal do vypršení.
 */
function fixedJson(data: unknown, status = 200) {
  const body = Buffer.from(JSON.stringify(data));
  return new Response(body, {
    status,
    // Connection: close — server po odpovědi spojení zavře, takže Safari konec odpovědi pozná vždy
    // (na LAN je nové spojení na každý 8MB kousek zanedbatelné). Klient má navíc vlastní pojistku.
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length), 'Cache-Control': 'no-store', Connection: 'close' },
  });
}

/** GET — kolik bajtů už server má (pro navázání po výpadku). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ uploadId: string }> }) {
  if (!isRequestAuthorized(request)) return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });
  const { uploadId } = await params;
  if (!ID.test(uploadId)) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  try {
    return NextResponse.json(await uploadStatus(uploadId));
  } catch (err) {
    if (err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

/** PUT ?offset=N, tělo = kousek (max. 8 MB). 409 → { received } a klient pokračuje odtud. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ uploadId: string }> }) {
  if (!isRequestAuthorized(request)) return NextResponse.json({ error: 'Nepřihlášeno' }, { status: 401 });
  const { uploadId } = await params;
  if (!ID.test(uploadId)) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const offset = Number(request.nextUrl.searchParams.get('offset'));
  if (!Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: 'Neplatný offset' }, { status: 400 });
  const declared = Number(request.headers.get('content-length'));
  if (declared > CHUNK_BYTES) return NextResponse.json({ error: 'Kousek je větší než 8 MB' }, { status: 413 });

  try {
    const buf = Buffer.from(await request.arrayBuffer());
    return fixedJson(await appendChunk(uploadId, offset, buf));
  } catch (err) {
    if (err instanceof UploadError) {
      const received = (err as UploadError & { received?: number }).received;
      return fixedJson({ error: err.message, ...(received !== undefined ? { received } : {}) }, err.status);
    }
    console.error('[RECORDINGS] chunk:', err);
    return NextResponse.json({ error: 'Zápis kousku selhal' }, { status: 500 });
  }
}
