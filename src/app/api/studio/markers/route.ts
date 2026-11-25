import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * Značky ze Studia. Čas = hodiny PC (epoch ms) okamžiku, kdy z repráku zaznělo synchronizační pípnutí.
 * Ukládají se hned při stisku, takže obnovení stránky ani pád nic neztratí.
 */
const validMs = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v - Date.now()) < 7 * 24 * 3600_000;

/** GET ?orderId=14&sinceMs=… */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const orderId = Number(sp.get('orderId'));
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) return NextResponse.json({ error: 'Chybí orderId' }, { status: 400 });
  const since = Number(sp.get('sinceMs')) || 0;
  const markers = await prisma.studioZnacka.findMany({
    where: { zakazka_id: orderId, start_ms: { gte: since } },
    orderBy: { start_ms: 'asc' },
  });
  return NextResponse.json({ markers });
}

/** POST { orderId, zaznamId, start_ms, poznamka? } → nová značka */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const orderId = Number(body?.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31) return NextResponse.json({ error: 'Chybí orderId' }, { status: 400 });
  if (!validMs(body?.start_ms)) return NextResponse.json({ error: 'Neplatný čas značky' }, { status: 400 });
  const exists = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: 'Zakázka neexistuje' }, { status: 404 });
  // Natáčení ze Studia; značka bez něj by se nedala spárovat s videem.
  const zaznamId = Number(body?.zaznamId);
  const zaznam = Number.isInteger(zaznamId) && zaznamId > 0 && zaznamId < 2 ** 31
    ? await prisma.zaznam.findFirst({ where: { id: zaznamId, zakazka_id: orderId }, select: { id: true } })
    : null;
  if (!zaznam) return NextResponse.json({ error: 'Natáčení neexistuje (smazané?) — spusťte ve Studiu nové.' }, { status: 409 });
  const marker = await prisma.studioZnacka.create({
    data: {
      zakazka_id: orderId,
      zaznam_id: zaznam.id,
      start_ms: body.start_ms,
      poznamka: typeof body.poznamka === 'string' ? body.poznamka.slice(0, 200) : null,
    },
  });
  return NextResponse.json({ marker });
}

/** PATCH { id, konec_ms } — konec akce */
export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Chybí id' }, { status: 400 });
  if (!validMs(body?.konec_ms)) return NextResponse.json({ error: 'Neplatný čas' }, { status: 400 });
  const m = await prisma.studioZnacka.findUnique({ where: { id } });
  if (!m) return NextResponse.json({ error: 'Značka nenalezena' }, { status: 404 });
  if (body.konec_ms <= m.start_ms) return NextResponse.json({ error: 'Konec musí být po začátku' }, { status: 400 });
  return NextResponse.json({ marker: await prisma.studioZnacka.update({ where: { id }, data: { konec_ms: body.konec_ms } }) });
}

/** DELETE ?id= — omylem stisknutá značka */
export async function DELETE(request: NextRequest) {
  const id = Number(request.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Chybí id' }, { status: 400 });
  await prisma.studioZnacka.delete({ where: { id } }).catch(() => null);
  return NextResponse.json({ success: true });
}
