import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = parseInt(resolvedParams.id);

    const order = await prisma.zakazka.findUnique({
      where: { id },
      include: {
        dily: { include: { dil: true } },
        zakaznik: true
      }
    });

    if (!order) {
      return NextResponse.json({ error: 'Zakázka nebyla nalezena' }, { status: 404 });
    }

    // Timegrapher extrakce
    let tgSummary = '';
    if (order.timegrapher_out) {
      try {
        const tg = typeof order.timegrapher_out === 'string' ? JSON.parse(order.timegrapher_out) : order.timegrapher_out;
        if (tg && tg['DU']) {
          tgSummary = `${tg['DU'].d} s/d, amp: ${tg['DU'].a}°, beat error: ${tg['DU'].b} ms (DU)`;
        }
      } catch (e) {}
    }

    // Vyměněné díly a servisní úkony
    const parts = order.dily.map(d => d.dil.nazev);
    let worksStr = parts.length > 0 ? parts.join(', ') : 'kompletní servis strojku, vyčištění, seřízení';
    if (order.diagnostika) {
      worksStr += ` | Diagnostika: ${order.diagnostika}`;
    }

    // Příslušenství
    const accList: string[] = [];
    if (order.prisl_box) accList.push('Originální krabička');
    if (order.prisl_papiry) accList.push('Dokumentace / Papíry');
    if (order.prisl_tah) accList.push('Ocelový tah');
    if (order.prisl_kuze) accList.push('Kožený řemínek');

    const cleanBrand = (order.znacka || 'hodinky').replace(/\s+/g, '_').toLowerCase();
    const cleanModel = (order.model || 'model').replace(/\s+/g, '_').toLowerCase();

    const faktaLines = [
      '# Aurivon - Fakta o hodinkách (Vygenerováno z Aurivon Hub)',
      `značka: ${order.znacka || ''}`,
      `model: ${order.model || ''}`,
      `rok: ${order.eshop_velikost ? `velikost ${order.eshop_velikost}` : 'neuvedeno'}`,
      `původ/příběh: Zákaznická servisní zakázka #${order.id}`,
      `mechanismus: ${order.kalibr || 'mechanický'}`,
      `průměr pouzdra: ${order.eshop_velikost || ''}`,
      `materiál pouzdra: ${order.material_pouzdra || 'nerezová ocel'}`,
      `řemínek/náramek: ${order.prisl_tah ? 'ocelový' : order.prisl_kuze ? 'kožený' : 'neuvedeno'}`,
      `stav před opravou: ${order.audit_vrypy ? 'vrypy na pouzdře, ' : ''}${order.audit_vlasecnice ? 'vlásečnice, ' : ''}${order.audit_sklo ? 'poškrábané sklíčko' : 'běžné opotřebení'}`,
      `stav nyní: ${order.stav === 'Hotovo' || order.stav === 'Dokončeno' ? 'vynikající, plně funkční po kompletním servisu' : 'v procesu renovace'}`,
      `provedené práce: ${worksStr}`,
      `přesnost chodu: ${tgSummary || 'v normě'}`,
      `cena: ${order.cena_odhad ? `${Math.round(order.cena_odhad)} Kč` : ''}`,
      `poznámky: Příslušenství: ${accList.length > 0 ? accList.join(', ') : 'pouze hodinky'}`,
      '',
      '# Jazyky výstupů',
      'jazyk_ig: cs',
      'jazyk_ebay: en',
      'jazyk_aukro: cs',
    ];

    const content = faktaLines.join('\n') + '\n';

    return new NextResponse(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="fakta_${cleanBrand}_${cleanModel}.txt"`,
      },
    });
  } catch (error) {
    console.error('Export fakta.txt error:', error);
    return NextResponse.json({ error: 'Chyba při exportu souboru' }, { status: 500 });
  }
}
