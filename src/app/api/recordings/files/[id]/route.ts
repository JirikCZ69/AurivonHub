import { NextRequest, NextResponse } from 'next/server';
import { deleteRecordingFile, moveRecordingFile } from '@/lib/recordings';
import { UploadError } from '@/lib/uploads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const parseId = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
};

const fail = (err: unknown, what: string) => {
  if (err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(`[RECORDINGS] ${what}:`, err);
  return NextResponse.json({ error: err instanceof Error ? err.message : `${what} selhalo` }, { status: 500 });
};

/** PATCH { zaznamId } — video patří k jinému natáčení (ruční spárování). */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const target = Number(body?.zaznamId);
  if (!Number.isInteger(target) || target <= 0 || target >= 2 ** 31) return NextResponse.json({ error: 'Chybí zaznamId' }, { status: 400 });
  try {
    await moveRecordingFile(id, target);
    return NextResponse.json({ success: true });
  } catch (err) { return fail(err, 'Přesun'); }
}

/** DELETE — smaže video (i rozpracované nahrávání nebo běžící přípravu). */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  try {
    return NextResponse.json({ success: true, ...(await deleteRecordingFile(id)) });
  } catch (err) { return fail(err, 'Smazání'); }
}
