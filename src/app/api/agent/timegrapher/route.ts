import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      where: {
        stav: {
          notIn: ['Hotovo', 'Dokončeno', 'Prodano', 'Prodáno', 'Uzavřeno']
        }
      },
      include: {
        zakaznik: true
      },
      orderBy: {
        id: 'desc'
      }
    });

    const formattedOrders = orders.map(o => ({
      id: o.id,
      znacka: o.znacka,
      model: o.model || '',
      stav: o.stav,
      zakaznik_jmeno: o.zakaznik?.jmeno || 'Neznámý',
      timegrapher_in: o.timegrapher_in ? JSON.parse(o.timegrapher_in) : null
    }));

    return NextResponse.json(formattedOrders);
  } catch (error) {
    console.error('Error fetching timegrapher orders:', error);
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const rawId = body.orderId ?? body.id;
    const stage = body.stage || (body.timegrapher_out ? 'out' : 'in');
    const tgData = body.timegrapher_in ?? body.timegrapher_out ?? body.timegrapher;
    
    if (!rawId || !tgData) {
      return NextResponse.json({ error: 'Missing id/orderId or timegrapher data payload' }, { status: 400 });
    }

    const orderId = parseInt(String(rawId), 10);
    const serializedData = typeof tgData === 'string' ? tgData : JSON.stringify(tgData);

    const updatePayload = stage === 'out' 
      ? { timegrapher_out: serializedData }
      : { timegrapher_in: serializedData };

    const order = await prisma.zakazka.update({
      where: { id: orderId },
      data: updatePayload
    });

    return NextResponse.json({ success: true, stage, order });
  } catch (error) {
    console.error('Error syncing timegrapher data:', error);
    return NextResponse.json({ error: 'Failed to sync data' }, { status: 500 });
  }
}
