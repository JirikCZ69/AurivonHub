import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { recordingLabel } from '@/lib/recordings';

export const dynamic = 'force-dynamic';

/**
 * Podklady pro okno „Vytvořit reel" v IG Návrzích (jediné místo, kde reel vzniká).
 *  - bez orderId: zakázky s počtem natáčení, ze kterých jde reel sestříhat (nejdřív ty, kde jde),
 *  - s orderId: údaje zakázky, všechna natáčení s důvodem, proč nejdou použít, a rozpracované reely.
 * Pravidla použitelnosti jsou tady (server), aby okno nemohlo nabídnout natáčení, na kterém střih spadne.
 */
export async function GET(request: NextRequest) {
  const orderId = Number(request.nextUrl.searchParams.get('orderId'));
  try {
    if (!orderId) return NextResponse.json({ orders: await orderList() });
    if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Neplatná zakázka' }, { status: 400 });
    const order = await prisma.zakazka.findUnique({
      where: { id: orderId },
      select: { id: true, znacka: true, model: true, kalibr: true, material_pouzdra: true, stav: true, typ_zakazky: true },
    });
    if (!order) return NextResponse.json({ error: `Zakázka #${orderId} neexistuje` }, { status: 404 });
    const zaznamy = await prisma.zaznam.findMany({
      where: { zakazka_id: orderId },
      include: { soubory: { select: { stav: true, trvani_s: true } }, _count: { select: { znacky: true } } },
      orderBy: [{ zacatek: 'asc' }, { id: 'asc' }],
    });
    const reels = await prisma.marketingAsset.findMany({
      where: { zakazka_id: orderId, typ: 'REEL' },
      select: { id: true, stav: true, natoceni_json: true, zaznam_id: true },
      orderBy: { id: 'desc' },
    });
    return NextResponse.json({
      order,
      recordings: zaznamy.map(z => {
        const r = usability(z);
        return {
          id: z.id, nazev: z.nazev, label: recordingLabel(z),
          totalSec: Math.round(z.soubory.reduce((s, f) => s + (f.stav === 'READY' ? f.trvani_s ?? 0 : 0), 0)),
          znacek: z._count.znacky, usable: r.usable, reason: r.reason,
        };
      }),
      reels: reels.map(a => ({
        id: a.id, stav: a.stav,
        natoceni: a.natoceni_json ?? (a.zaznam_id ? JSON.stringify([a.zaznam_id]) : null),
      })),
    });
  } catch (err) {
    console.error('[ReelSetup]', err);
    return NextResponse.json({ error: 'Údaje pro reel se nepodařilo načíst' }, { status: 500 });
  }
}

type Rec = {
  stav: string; analyza_stav: string | null; soubory: { stav: string }[]; _count: { znacky: number };
};

/** Jde z natáčení sestříhat reel? Když ne, proč — větou pro hodináře. */
function usability(z: Rec): { usable: boolean; reason: string | null } {
  const files = z.soubory;
  if (!files.some(f => f.stav === 'READY')) {
    if (files.some(f => ['UPLOADING', 'UPLOADED', 'PROCESSING'].includes(f.stav))) return { usable: false, reason: 'Video se ještě nahrává nebo připravuje.' };
    if (files.some(f => f.stav === 'FAILED')) return { usable: false, reason: 'Příprava videa selhala — nahrajte ho znovu v detailu zakázky.' };
    return { usable: false, reason: 'Chybí video z iPhonu — nahrajte ho přes iPhone Drop.' };
  }
  if (z._count.znacky === 0) return { usable: false, reason: 'Nemá značky ze Studia (pedál / tlačítko), střih neví, kde je akce.' };
  if (z.analyza_stav === 'RUNNING') return { usable: false, reason: 'AI právě prochází video — za pár minut to půjde.' };
  return { usable: true, reason: null };
}

async function orderList() {
  const orders = await prisma.zakazka.findMany({
    where: { stav: { notIn: ['Prodano', 'Prodáno'] } },
    select: {
      id: true, znacka: true, model: true, stav: true,
      zaznamy: { select: { stav: true, analyza_stav: true, soubory: { select: { stav: true } }, _count: { select: { znacky: true } } } },
    },
    orderBy: { id: 'desc' },
  });
  return orders
    .map(o => ({
      id: o.id, znacka: o.znacka, model: o.model, stav: o.stav,
      natoceni: o.zaznamy.length,
      pouzitelnych: o.zaznamy.filter(z => usability(z).usable).length,
    }))
    .sort((a, b) => Number(b.pouzitelnych > 0) - Number(a.pouzitelnych > 0) || b.id - a.id);
}
