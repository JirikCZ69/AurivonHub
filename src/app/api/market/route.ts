import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { MarketItemsSchema } from '@/lib/zodSchemas';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search');

    let where = {};
    if (search) {
      where = {
        OR: [
          { brand: { contains: search } },
          { model: { contains: search } },
          { reference: { contains: search } },
          { caliber: { contains: search } }
        ]
      };
    }

    const data = await prisma.marketData.findMany({
      where,
      orderBy: { last_updated: 'desc' }
    });

    return NextResponse.json(data);
  } catch (error) {
    console.error('Error fetching market data:', error);
    return NextResponse.json({ error: 'Failed to fetch' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    // Dávka i jednotlivý záznam.
    const body = await request.json().catch(() => null);
    const parsed = MarketItemsSchema.safeParse(Array.isArray(body) ? body : [body]);
    if (!parsed.success) return NextResponse.json({ error: 'Neplatná tržní data' }, { status: 400 });
    const created = await prisma.marketData.createMany({ data: parsed.data });
    return NextResponse.json({ success: true, count: created.count });
  } catch (error) {
    console.error('Error syncing market data:', error);
    return NextResponse.json({ error: 'Failed to sync' }, { status: 500 });
  }
}
