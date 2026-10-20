import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const resolvedParams = await params;
    const token = resolvedParams.token;

    if (!token) {
      return NextResponse.json({ error: 'Chybí sledovací token' }, { status: 400 });
    }

    const order = await prisma.zakazka.findUnique({
      where: { trackingToken: token },
      include: {
        zakaznik: {
          select: { jmeno: true }
        },
        fotky: {
          orderBy: { orderIndex: 'asc' },
          select: { url_cesta: true, typ: true, orderIndex: true }
        }
      }
    });

    if (!order) {
      return NextResponse.json({ error: 'Zakázka s tímto kódem nebyla nalezena' }, { status: 404 });
    }

    // Timegrapher extrakce
    let tgSummary = null;
    if (order.timegrapher_out) {
      try {
        const tg = typeof order.timegrapher_out === 'string' ? JSON.parse(order.timegrapher_out) : order.timegrapher_out;
        if (tg && tg['DU']) {
          tgSummary = {
            rate: tg['DU'].d,
            amplitude: tg['DU'].a,
            beatError: tg['DU'].b,
            positionsCount: Object.keys(tg).length
          };
        }
      } catch (e) {}
    }

    // Mapování fází servisu
    // Stavy: 'Prijato' -> 'Diagnostika' -> 'Servis' -> 'Seřizování' -> 'Hotovo' / 'Dokonceno'
    const statusMap: Record<string, number> = {
      'Prijato': 1,
      'Přijato': 1,
      'Diagnostika': 2,
      'Opravuje se': 3,
      'V servisu': 3,
      'Servis': 3,
      'Čeká na díly': 3,
      'Seřizování': 4,
      'Testování': 4,
      'Hotovo': 5,
      'Dokončeno': 5,
      'Předáno': 5,
      'Na prodej': 5,
      'Prodáno': 5,
      'Prodano': 5
    };
    const currentStep = statusMap[order.stav] || 2;

    const safeDto = {
      orderId: order.id,
      brand: order.znacka,
      model: order.model || 'Klasické hodinky',
      caliber: order.kalibr,
      caseMaterial: order.material_pouzdra,
      serialNumber: order.serial_number,
      customerName: order.zakaznik?.jmeno || 'Vážený zákazník',
      status: order.stav,
      currentStep,
      receivedAt: order.prijato_kdy,
      completedAt: order.dokonceno_kdy,
      deadline: order.deadline,
      photos: order.fotky,
      timegrapher: tgSummary,
      hasProtocol: order.stav === 'Hotovo' || order.stav === 'Dokončeno',
      protocolUrl: `/api/orders/${order.id}/protocol`
    };

    return NextResponse.json(safeDto);
  } catch (error: any) {
    console.error('Tracking API error:', error);
    return NextResponse.json({ error: 'Chyba serveru' }, { status: 500 });
  }
}
