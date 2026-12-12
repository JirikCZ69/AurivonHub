import { NextResponse } from 'next/server';
import { listTimegrapherOrders } from '@/lib/timegrapherStore';

export const dynamic = 'force-dynamic';

/** Zakázky pro Timegrapher v Hubu — stejný seznam jako pro AurivonTG (i s uloženým měřením). */
export async function GET() {
  try {
    return NextResponse.json(await listTimegrapherOrders(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Error fetching timegrapher orders:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst zakázky' }, { status: 500 });
  }
}
