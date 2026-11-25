import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { recordOrderEvent } from '@/lib/orderEvents';
import { isSoldState } from '@/lib/orderStates';
import { buildEbayPreview, EbayError, getEbayStatus, publishToEbay, withdrawFromEbay } from '@/lib/ebay';

export const dynamic = 'force-dynamic';

const parseId = (raw: string) => { const id = Number(raw); return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null; };

/** Náhled inzerátu (bez volání eBay) + stav napojení. ?price= cena v měně marketplace. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const o = await prisma.zakazka.findUnique({ where: { id }, include: { fotky: true } });
  if (!o) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });
  const status = await getEbayStatus();
  const price = Number(new URL(request.url).searchParams.get('price')) || null;
  return NextResponse.json({
    status,
    preview: buildEbayPreview(o, status.settings, price),
    listing: { itemId: o.ebayItemId, offerId: o.ebay_offer_id, stav: o.ebay_stav, chyba: o.ebay_chyba, stav_zakazky: o.stav },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

/** publish (po schválení náhledu, confirm=true) · withdraw (stažení přes API) · manualEnded (stáhl jsem ručně). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
  const body = await request.json().catch(() => ({})) as { action?: string; price?: number; confirm?: boolean };
  try {
    if (body.action === 'publish') {
      if (body.confirm !== true) return NextResponse.json({ error: 'Vystavení je potřeba potvrdit' }, { status: 400 });
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 1 || price > 1_000_000) return NextResponse.json({ error: 'Neplatná cena' }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await publishToEbay(id, price)) });
    }
    if (body.action === 'withdraw') {
      const ok = await withdrawFromEbay(id);
      if (!ok) return NextResponse.json({ error: 'Inzerát se nepodařilo stáhnout (viz chyba u zakázky)' }, { status: 502 });
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'manualEnded') {
      // Hodinář inzerát ukončil sám na eBay (nebo byl zadaný ručně) — jen zápis, eBay se nevolá.
      const o = await prisma.zakazka.findUnique({ where: { id }, select: { ebayItemId: true, stav: true } });
      if (o?.ebayItemId) {
        const sold = isSoldState(o.stav);
        await prisma.zakazka.update({
          where: { id },
          data: { ebayItemId: null, ebay_stav: 'ENDED', ebay_chyba: null, listingStatus: sold ? 'SOLD_DELISTED' : 'UNLISTED', ...(sold ? {} : { listedAt: null }) },
        });
        await recordOrderEvent(id, 'EBAY_ENDED_MANUAL', null, null, { listingId: o.ebayItemId });
      }
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
  } catch (err) {
    if (err instanceof EbayError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[eBay]', err);
    return NextResponse.json({ error: 'Chyba při komunikaci s eBay' }, { status: 500 });
  }
}
