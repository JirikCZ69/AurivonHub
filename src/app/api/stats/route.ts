import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET() {
  try {
    // 1. Total active orders (not finished or sold)
    const activeOrdersCount = await prisma.zakazka.count({
      where: {
        stav: {
          notIn: ['Prodano', 'Hotovo', 'Dokončeno', 'Zruseno']
        }
      }
    });

    // 2. Fetch all orders with parts for revenue, expenses, and profit
    const allOrders = await prisma.zakazka.findMany({
      include: {
        dily: {
          include: {
            dil: true
          }
        }
      }
    });

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let totalRevenue = 0;
    let totalExpenses = 0;
    let monthlyProfit = 0;

    for (const order of allOrders) {
      // Calculate parts cost and revenue
      const partsRevenue = order.dily.reduce((acc, item) => {
        const itemPrice = item.cena_kus_zapoctena ?? (item.dil?.prodejni_cena ?? 0);
        return acc + itemPrice * item.mnozstvi;
      }, 0);

      const partsCost = order.dily.reduce((acc, item) => {
        const cost = item.dil?.nakupni_cena ?? 0;
        return acc + cost * item.mnozstvi;
      }, 0);

      // Order labor & other costs
      const laborRevenue = order.cena_prace || (order.cena_odhad || 0);
      const otherCosts = order.naklady_ostatni || 0;

      const orderRevenue = laborRevenue + partsRevenue;
      const orderExpenses = otherCosts + partsCost;
      const orderProfit = orderRevenue - orderExpenses;

      totalRevenue += orderRevenue;
      totalExpenses += orderExpenses;

      // Check if finished or registered this month
      const orderDate = order.dokonceno_kdy || order.prijato_kdy;
      if (orderDate && new Date(orderDate) >= startOfMonth) {
        monthlyProfit += orderProfit;
      }
    }

    // 3. Low stock parts (skladem <= min_limit)
    const allParts = await prisma.dil.findMany({
      orderBy: { nazev: 'asc' }
    });

    const lowStockParts = allParts.filter(part => part.skladem <= part.min_limit);

    const ordersMissingParts = allOrders.filter(o => o.chybejici_dily && o.chybejici_dily.trim() !== "");

    // 4. Inventory Value
    const inventoryValue = allParts.reduce((acc, part) => {
      const price = part.nakupni_cena || part.prodejni_cena || 0;
      return acc + (part.skladem * price);
    }, 0);

    // 5. Orders by stav
    const ordersByStavRaw = await prisma.zakazka.groupBy({
      by: ['stav'],
      _count: {
        id: true
      }
    });

    const ordersByStav = ordersByStavRaw.map(item => ({
      stav: item.stav,
      count: item._count.id
    }));

    return NextResponse.json({
      activeOrders: activeOrdersCount,
      monthlyProfit: monthlyProfit,
      revenue: totalRevenue,
      expenses: totalExpenses,
      inventoryValue: inventoryValue,
      lowStockParts: lowStockParts, ordersMissingParts: ordersMissingParts,
      ordersByStav: ordersByStav
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    return NextResponse.json({ error: 'Failed to fetch statistics' }, { status: 500 });
  }
}
