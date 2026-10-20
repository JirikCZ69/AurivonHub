import prisma from '@/lib/prisma';

export async function checkMarginRisk(
  orderId: number, 
  brand: string | null, 
  modelName: string | null, 
  cena_odhad: number | null, 
  cena_prace: number | null
) {
  if (!brand) return;
  
  try {
    const marketMatch = await prisma.marketData.findFirst({
      where: { brand: { contains: brand } }
    });
    
    if (marketMatch && marketMatch.serviced_avg_price) {
      const cost = (cena_odhad || 0) + (cena_prace || 0);
      const expectedRevenue = marketMatch.serviced_avg_price;
      const margin = (expectedRevenue - cost) / expectedRevenue;
      
      if (margin < 0.25 && margin > 0) {
        await prisma.marketAlert.create({
          data: {
            type: 'warning',
            title: `Maržové Riziko: ${brand} ${modelName || ''}`,
            message: `Zakázka #${orderId}: Odhadované náklady (${cost} Kč) snižují marži pod 25% vzhledem k tržní ceně po servisu (${expectedRevenue} Kč). Zvaž rozprodej na díly.`
          }
        });
      }
    }
  } catch (e) {
    console.error('[Margin Guardian] Error checking margin risk:', e);
  }
}
