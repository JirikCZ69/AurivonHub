import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { publicBaseUrl, acknowledgeOffer, copyToDraft, discardOffer, listOffers, OfferError, saveDraft, sendDraft } from '@/lib/offers';

export const dynamic = 'force-dynamic';

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
}

function fail(err: unknown) {
  if (err instanceof OfferError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error('[Offer]', err);
  return NextResponse.json({ error: 'Nabídku se nepodařilo uložit' }, { status: 500 });
}

/** Všechny verze nabídky zakázky (nejnovější první). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
  try {
    const order = await prisma.zakazka.findUnique({ where: { id }, select: { trackingToken: true } });
    const base = publicBaseUrl();
    return NextResponse.json({
      offers: await listOffers(id),
      trackPath: order?.trackingToken ? `/track/${order.trackingToken}` : null,
      publicBase: base,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) { return fail(err); }
}

/**
 * Akce hodináře: save (koncept), send (odeslat koncept zákazníkovi), copy (nová verze z existující),
 * discard (smazat koncept / stáhnout čekající), ack (potvrzení upozornění v liště).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Neplatný požadavek' }, { status: 400 }); }
  const offerId = Number(body.offerId);
  try {
    switch (body.action) {
      case 'save': return NextResponse.json({ offer: await saveDraft(id, body as never) });
      case 'send': return NextResponse.json({ offer: await sendDraft(id, offerId) });
      case 'copy': return NextResponse.json({ offer: await copyToDraft(id, offerId) });
      case 'discard': await discardOffer(id, offerId); return NextResponse.json({ ok: true });
      case 'ack': await acknowledgeOffer(id, offerId); return NextResponse.json({ ok: true });
      default: return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
    }
  } catch (err) { return fail(err); }
}
