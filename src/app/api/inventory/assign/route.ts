import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

    const qty = Number(body.quantity);
    const pId = Number(body.partId);
    const oId = Number(body.orderId);

    if (!Number.isInteger(qty) || qty <= 0 || qty >= 2 ** 31) {
      return NextResponse.json({ error: 'Neplatné množství (musí být kladné celé číslo)' }, { status: 400 });
    }
    if (!Number.isInteger(pId) || !Number.isInteger(oId)) {
      return NextResponse.json({ error: 'Neplatné ID dílu nebo zakázky' }, { status: 400 });
    }

    const [part, order] = await Promise.all([
      prisma.dil.findUnique({ where: { id: pId } }),
      prisma.zakazka.findUnique({ where: { id: oId }, select: { id: true } }),
    ]);
    if (!part) return NextResponse.json({ error: 'Díl nenalezen' }, { status: 404 });
    if (!order) return NextResponse.json({ error: 'Zakázka nenalezena' }, { status: 404 });

    // Podmíněný odpis uvnitř transakce: dvě souběžná vydání nikdy nepošlou sklad do mínusu.
    const created = await prisma.$transaction(async (tx) => {
      const dec = await tx.dil.updateMany({
        where: { id: pId, skladem: { gte: qty } },
        data: { skladem: { decrement: qty } },
      });
      if (dec.count === 0) throw new Error('OUT_OF_STOCK');
      return tx.zakazkaDil.create({
        data: { zakazka_id: oId, dil_id: pId, mnozstvi: qty, cena_kus_zapoctena: part.nakupni_cena },
      });
    });

    return NextResponse.json({ success: true, data: created });
  } catch (error) {
    if (error instanceof Error && error.message === 'OUT_OF_STOCK') {
      return NextResponse.json({ error: 'Není dostatek kusů na skladě' }, { status: 409 });
    }
    console.error('Assign Part Error:', error);
    return NextResponse.json({ error: 'Chyba při vydávání dílu' }, { status: 500 });
  }
}
