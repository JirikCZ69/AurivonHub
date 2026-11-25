import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { deleteSession, renameSession } from '@/lib/recordings';
import { UploadError } from '@/lib/uploads';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const parseId = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
};

/** PATCH { nazev?, finished? } — přejmenování / konec natáčení ve Studiu. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const exists = await prisma.zaznam.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: 'Natáčení nenalezeno' }, { status: 404 });
  if (typeof body?.nazev === 'string' || body?.nazev === null) await renameSession(id, body.nazev);
  if (body?.finished === true) await prisma.zaznam.update({ where: { id }, data: { konec: new Date() } });
  return NextResponse.json({ success: true });
}

/** DELETE — natáčení omylem / se špatným začátkem: videa, proxy a značky pryč. Reely zůstanou v Návrzích. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  try {
    return NextResponse.json({ success: true, ...(await deleteSession(id)) });
  } catch (err) {
    if (err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[RECORDINGS] delete session:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Smazání selhalo' }, { status: 500 });
  }
}
