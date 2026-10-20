import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { orderId, partId, quantity } = body;

    if (!orderId || !partId || !quantity) {
      return NextResponse.json({ error: 'Chybí povinná pole' }, { status: 400 });
    }

    const qty = parseInt(quantity, 10);
    const pId = parseInt(partId, 10);
    const oId = parseInt(orderId, 10);

    if (isNaN(qty) || qty <= 0) {
      return NextResponse.json({ error: 'Neplatné množství (musí být kladné číslo)' }, { status: 400 });
    }
    if (isNaN(pId) || isNaN(oId)) {
      return NextResponse.json({ error: 'Neplatné ID' }, { status: 400 });
    }

    const part = await prisma.dil.findUnique({ where: { id: pId } });
    if (!part) {
      return NextResponse.json({ error: 'Díl nenalezen' }, { status: 404 });
    }

    if (part.skladem < qty) {
      return NextResponse.json({ error: 'Není dostatek kusů na skladě' }, { status: 400 });
    }

    // Transakce: Vytvoření vazby a odečtení ze skladu
    const result = await prisma.$transaction([
      prisma.zakazkaDil.create({
        data: {
          zakazka_id: oId,
          dil_id: pId,
          mnozstvi: qty,
          cena_kus_zapoctena: part.nakupni_cena || 0
        }
      }),
      prisma.dil.update({
        where: { id: pId },
        data: { skladem: part.skladem - qty }
      })
    ]);

    return NextResponse.json({ success: true, data: result[0] });
  } catch (error) {
    console.error("Assign Part Error:", error);
    return NextResponse.json({ error: 'Chyba při vydávání dílu' }, { status: 500 });
  }
}
