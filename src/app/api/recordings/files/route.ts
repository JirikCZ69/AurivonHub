import { NextRequest, NextResponse } from 'next/server';
import { CHUNK_BYTES, registerFile } from '@/lib/recordings';
import { UploadError } from '@/lib/uploads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST { orderId, zaznamId?, name, size, lastModified? } → { uploadId, received, chunkSize, duplicate }
 * Stejný soubor (název + velikost) u zakázky vrátí rozpracované nahrávání → navázání po výpadku.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  try {
    const orderId = Number(body?.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) throw new UploadError('Vyberte zakázku, ke které video patří.');
    const { file, received, duplicate } = await registerFile({
      orderId,
      name: String(body?.name || ''),
      size: Number(body?.size),
      lastModified: Number(body?.lastModified) || undefined,
      zaznamId: Number(body?.zaznamId) || undefined,
    });
    return NextResponse.json({
      fileId: file.id, uploadId: file.upload_id, size: file.velikost, received, chunkSize: CHUNK_BYTES, duplicate, stav: file.stav,
    });
  } catch (err) {
    if (err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[RECORDINGS] register:', err);
    return NextResponse.json({ error: 'Soubor se nepodařilo založit' }, { status: 500 });
  }
}
