import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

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
    const body = await request.json();
    // Allow batch inserts from the Windows Agent
    const items = Array.isArray(body) ? body : [body];
    
    // UPSERT logic: We match by brand + model + reference (or caliber) but Prisma upsert requires unique constraints.
    // Since we didn't set a composite unique key, we will just clear old and insert new, OR insert new and delete old.
    // For simplicity of this "plosne" data, let's just insert all. A production app might use a unique key.
    
    const created = await prisma.marketData.createMany({
      data: items.map(item => ({
        brand: item.brand,
        model: item.model,
        reference: item.reference || null,
        caliber: item.caliber || null,
        avg_price_czk: parseFloat(item.avg_price_czk),
        price_trend: parseFloat(item.price_trend || 0),
        data_source: item.data_source || 'Unknown'
      }))
    });

    return NextResponse.json({ success: true, count: created.count });
  } catch (error) {
    console.error('Error syncing market data:', error);
    return NextResponse.json({ error: 'Failed to sync' }, { status: 500 });
  }
}
