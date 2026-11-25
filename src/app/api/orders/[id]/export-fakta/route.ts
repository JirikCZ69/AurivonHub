import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { parseTimegrapher } from '@/lib/protocol';
import { accessoriesOf, diagnosticLines } from '@/lib/orderFacts';

/** fakta.txt pro copywriting. Chybějící údaj = „neuvedeno" (dřív se dosazovaly vymyšlené hodnoty). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({ where: { id }, include: { dily: { include: { dil: true } } } });
    if (!order) return NextResponse.json({ error: 'Zakázka nebyla nalezena' }, { status: 404 });

    const na = 'neuvedeno';
    const tg = parseTimegrapher(order.timegrapher_out);
    const tgLine = tg.length
      ? tg.map(r => `${r.pos}: ${r.d ?? '–'} s/d, ${r.a ?? '–'}°, ${r.b ?? '–'} ms`).join(' | ')
      : 'neměřeno';
    const intake = [
      order.audit_vlasecnice && 'vlásečnice',
      order.audit_vrypy && 'hluboké vrypy',
      order.audit_cifernik && 'poškozený ciferník',
      order.audit_sklo && 'poškozené sklo',
      order.audit_lumi && 'chybějící lumi',
      order.audit_jine,
    ].filter(Boolean);
    const works = [...diagnosticLines(order.diagnostika), ...order.dily.map(d => `výměna: ${d.dil.nazev}`)];
    const acc = accessoriesOf(order);

    const lines = [
      '# Aurivon - Fakta o hodinkách (export z Aurivon Hub)',
      `značka: ${order.znacka}`,
      `model: ${order.model || na}`,
      `typ zakázky: ${order.typ_zakazky === 'Flip' ? 'ateliérový prodej' : 'zákaznický servis'} #${order.id}`,
      `kalibr: ${order.kalibr || na}`,
      `velikost pouzdra: ${order.eshop_velikost || na}`,
      `materiál pouzdra: ${order.material_pouzdra || na}`,
      `výrobní číslo: ${order.serial_number || na}`,
      `stav při příjmu: ${intake.length ? intake.join(', ') : 'bez zaznamenaných vad'}`,
      `aktuální stav zakázky: ${order.stav}`,
      `provedené práce: ${works.length ? works.join('; ') : na}`,
      `měření vibrografu (výstup): ${tgLine}`,
      `příslušenství: ${acc.length ? acc.join(', ') : 'pouze hodinky'}`,
      `cena: ${order.cena_odhad ? `${Math.round(order.cena_odhad)} Kč` : na}`,
      '',
      '# Jazyky výstupů',
      'jazyk_ig: cs',
      'jazyk_ebay: en',
      'jazyk_aukro: cs',
    ];

    const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
    const filename = `fakta_${ascii(order.znacka)}_${ascii(order.model || 'model')}.txt`;
    return new NextResponse(lines.join('\n') + '\n', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` },
    });
  } catch (error) {
    console.error('Export fakta.txt error:', error);
    return NextResponse.json({ error: 'Chyba při exportu souboru' }, { status: 500 });
  }
}
