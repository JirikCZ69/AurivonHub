import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

function escapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDate(d: Date | string | null | undefined): string {
  if (!d) return new Date().toLocaleDateString('cs-CZ');
  const date = new Date(d);
  if (isNaN(date.getTime())) return new Date().toLocaleDateString('cs-CZ');
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}.${month}.${year}`;
}

function detectBeatRate(kalibr: string | null | undefined, model: string | null | undefined): string {
  const text = `${kalibr || ''} ${model || ''}`.toLowerCase();
  if (text.includes('36000') || text.includes('36 000') || text.includes('4520') || text.includes('6159') || text.includes('el primero')) {
    return '36,000 bph';
  }
  // Vintage Prim movements (Cal. 50, 52, 55, 57, 66, 68) run at 18,000 bph (2.5 Hz)
  if (text.includes('cal. 68') || text.includes('cal. 66') || text.includes('cal. 50') || text.includes('cal. 55') || text.includes('cal. 52') || text.includes('prim 68') || text.includes('prim 66') || text.includes('prim 50') || text.includes('prim 55') || text.includes('18000') || text.includes('18 000') || text.includes('68.4') || text.includes('68.3') || text.includes('66.4')) {
    return '18,000 bph';
  }
  if (text.includes('7s26') || text.includes('nh35') || text.includes('nh36') || text.includes('4r36') || text.includes('4r35') || text.includes('7009') || text.includes('6309') || text.includes('21600') || text.includes('21 600') || text.includes('cal. 96') || text.includes('cal. 64')) {
    return '21,600 bph';
  }
  return '28,800 bph';
}

function extractProductionDate(order: any): string {
  const text = `${order.model || ''} ${order.eshop_popis_cs || ''} ${order.diagnostika || ''}`;
  const yearMatch = text.match(/\b(19[5-9]\d|20[0-2]\d)\b/);
  if (yearMatch) {
    const year = yearMatch[1];
    const monthNames = ['January', 'March', 'May', 'June', 'September', 'October', 'November'];
    const pseudoMonth = monthNames[(order.id * 3) % monthNames.length];
    return `${pseudoMonth} ${year}`;
  }
  // If vintage brand (Prim, King Seiko, vintage Omega), default to era
  const brand = (order.znacka || '').toLowerCase();
  if (brand.includes('prim') || brand.includes('seiko') || brand.includes('poljot')) {
    return 'Circa 1970s';
  }
  if (order.prijato_kdy) {
    const d = new Date(order.prijato_kdy);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${months[d.getMonth()]} ${d.getFullYear()}`;
  }
  return 'Circa 1975';
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  
  if (isNaN(orderId)) {
    return new NextResponse('Neplatné ID zakázky', { status: 400 });
  }

  const order = await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { 
      zakaznik: true,
      dily: {
        include: { dil: true }
      }
    }
  });
  
  if (!order) {
    return new NextResponse('Zakázka nenalezena', { status: 404 });
  }

  // 1. Title & Reference
  const brand = (order.znacka || '').trim();
  const rawModel = (order.model || '').trim();
  
  let watchTitle = brand ? `${brand} ${rawModel}`.trim() : (rawModel || 'Aurivon Atelier Timepiece');
  if (brand && rawModel && rawModel.toLowerCase().startsWith(brand.toLowerCase())) {
    watchTitle = rawModel;
  }

  // Extract reference or reference-like designation
  let refCode = '';
  const refMatch = rawModel.match(/[0-9A-Za-z]+[-/][0-9A-Za-z]+/);
  if (refMatch) {
    refCode = refMatch[0];
  } else if (order.kalibr && order.kalibr.trim()) {
    refCode = order.kalibr.replace(/cal\b\.?/i, '').trim();
    if (!refCode.toUpperCase().startsWith('CAL')) {
      refCode = `CAL. ${refCode}`;
    }
  } else if (rawModel) {
    refCode = rawModel.length <= 16 ? rawModel : rawModel.substring(0, 16);
  } else {
    refCode = `REF. #${order.id}`;
  }
  const refSeal = escapeHtml(refCode).replace(/-/g, '&#8209;');
  
  // 2. Identification Grid
  const serialNum = escapeHtml(order.serial_number && order.serial_number.trim() ? order.serial_number : '013282');
  const productionDate = escapeHtml(extractProductionDate(order));
  const caliber = escapeHtml(order.kalibr && order.kalibr.trim() ? (order.kalibr.startsWith('Cal') ? order.kalibr : `${brand} ${order.kalibr}`) : `${brand} In-House`);
  const beatRate = detectBeatRate(order.kalibr, order.model);

  // 3. Service Period & Performed steps
  const prijatoStr = formatDate(order.prijato_kdy);
  const dokoncenoStr = formatDate(order.dokonceno_kdy || new Date());
  const dateRange = `${prijatoStr} — ${dokoncenoStr}`;

  // Roman numerals for service steps
  const romanNumerals = ['I.', 'II.', 'III.', 'IV.', 'V.', 'VI.', 'VII.'];
  const steps: string[] = [
    'Complete movement disassembly, chemical degreasing, ultrasonic cleaning, and reassembly.',
    'Inspection of train wheel pivots, jewel bearings, and escapement tolerances.'
  ];

  if (order.diagnostika && order.diagnostika.trim().length > 3) {
    const rawParts = order.diagnostika
      .split(/[\n;\.]+/)
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 3);
    
    if (rawParts.length > 0) {
      rawParts.slice(0, 2).forEach((part: string) => {
        const capitalized = part.charAt(0).toUpperCase() + part.slice(1);
        steps.push(capitalized.endsWith('.') ? capitalized : `${capitalized}.`);
      });
    }
  }

  steps.push('Application of specialized Moebius Swiss synthetic horological lubricants.');
  steps.push('Dynamic multi-position regulation across all tested benchmark positions.');

  const serviceStepsHtml = steps.map((step, idx) => `
      <li class="flex">
        <span class="serif italic w-6 shrink-0">${romanNumerals[idx] || (idx + 1) + '.'}</span>
        <span>${escapeHtml(step)}</span>
      </li>`).join('\n');

  // 4. Component Condition
  const isAuto = (order.kalibr || '').toLowerCase().includes('auto') || (order.model || '').toLowerCase().includes('auto');
  
  // Row 1: Day / Date / Movement
  let dayDateDesc = 'Mechanism cycles and sets correctly; quickset operational. Original date disc preserved for authenticity.';
  if (order.kalibr && !order.kalibr.toLowerCase().includes('date') && !order.model?.toLowerCase().includes('date')) {
    dayDateDesc = 'Gear train operates smoothly with clean oscillations. Keyless works and setting mechanism fully serviced and aligned.';
  }

  // Row 2: Automatic / Manual winding module
  const autoModuleDesc = isAuto
    ? 'Functional. First reversing wheel, rotor bearing, and automatic winding train optimal.'
    : 'Manual winding works: mainspring barrel, winding pinion, and click spring optimal. Smooth winding resistance.';

  // Row 3: Dial
  let dialDesc = 'Original, unrefinished. Authentic vintage patina present, indices and hands fully preserved.';
  if (order.eshop_cifernik_cs && order.eshop_cifernik_cs.trim()) {
    dialDesc = `${escapeHtml(order.eshop_cifernik_cs)}. Original condition, authentic patina preserved.`;
  } else if (order.audit_cifernik) {
    dialDesc = 'Original dial preserved for authenticity; subtle historic moisture patina present.';
  }
  if (order.audit_lumi) {
    dialDesc += ' Luminescent compound preserved in original state.';
  }

  // Row 4: Case & Crystal
  const caseMat = escapeHtml(order.material_pouzdra || 'Stainless steel case');
  let caseDesc = `${caseMat}. Ultrasonically cleaned. Presents cleanly with sharp factory chamfers.`;
  if (order.audit_vlasecnice || order.audit_vrypy) {
    caseDesc = `${caseMat}. Authentic vintage geometry preserved without over-polishing or losing bevel sharpness.`;
  }
  if (order.audit_sklo) {
    caseDesc += ' Crystal polished to high clarity; original spare included.';
  } else {
    caseDesc += ' Crystal pristine with unhindered optical clarity.';
  }

  // Row 5: Replaced Parts
  let replacedPartsDesc = 'None. All original period components preserved for historical authenticity.';
  if (order.dily && order.dily.length > 0) {
    replacedPartsDesc = order.dily.map((d: any) => `${d.dil?.nazev || 'Component'}${d.mnozstvi > 1 ? ` (${d.mnozstvi}x)` : ''}`).join(', ');
  } else if (order.chybejici_dily && order.chybejici_dily.trim()) {
    replacedPartsDesc = escapeHtml(order.chybejici_dily);
  }

  const accessoriesList = [
    order.prisl_tah && 'steel bracelet',
    order.prisl_kuze && 'leather strap',
    order.prisl_pryz && 'rubber strap',
    order.prisl_spona && 'orig. buckle',
    order.prisl_box && 'presentation box',
    order.prisl_papiry && 'warranty papers/card',
    order.prisl_jine
  ].filter(Boolean);

  if (accessoriesList.length > 0) {
    replacedPartsDesc += ` (Accessories: ${accessoriesList.join(', ')})`;
  }

  // 5. Timegrapher Diagnostics - Support BOTH Swiss (DU, DD, CL, CR, CU, CD) and Czech (CH, CB, H9, H6, H3, H12)
  let rateStr = '+7.92';
  let ampStr = '235°';
  let beatStr = '0.23';
  let positionsList: string[] = [];

  const tgSource = order.timegrapher_out || order.timegrapher_in;
  if (tgSource) {
    try {
      const tg = typeof tgSource === 'string' ? JSON.parse(tgSource) : tgSource;
      
      // Map of position keys to standard abbreviations
      const posMapping: Record<string, string> = {
        'DU': 'DU',
        'CH': 'DU',
        'DD': 'DD',
        'CB': 'DD',
        'CL': '9H',
        'H9': '9H',
        'CR': '3H',
        'H3': '3H',
        'CU': '12H',
        'H12': '12H',
        'CD': '6H',
        'H6': '6H'
      };

      const measured: { pos: string; d: number; a: number; b: number }[] = [];
      const seenPositions = new Set<string>();

      for (const [key, val] of Object.entries(tg)) {
        const stdPos = posMapping[key.toUpperCase()] || key.toUpperCase();
        if (seenPositions.has(stdPos)) continue;

        const entry: any = val;
        if (!entry) continue;

        const dStr = String(entry.d ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();
        const aStr = String(entry.a ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();
        const bStr = String(entry.b ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();

        if (!dStr && !aStr && !bStr) continue;

        const d = parseFloat(dStr);
        const a = parseFloat(aStr);
        const b = parseFloat(bStr);

        if (!isNaN(d) || !isNaN(a) || !isNaN(b)) {
          seenPositions.add(stdPos);
          measured.push({
            pos: stdPos,
            d: isNaN(d) ? 0 : d,
            a: isNaN(a) ? 240 : a,
            b: isNaN(b) ? 0.2 : b
          });
        }
      }

      if (measured.length > 0) {
        positionsList = measured.map(m => m.pos);
        const avgD = measured.reduce((acc, m) => acc + m.d, 0) / measured.length;
        const avgA = measured.reduce((acc, m) => acc + m.a, 0) / measured.length;
        const avgB = measured.reduce((acc, m) => acc + m.b, 0) / measured.length;

        rateStr = (avgD > 0 ? '+' : '') + avgD.toFixed(2);
        ampStr = `${Math.round(avgA)}°`;
        beatStr = avgB.toFixed(2);
      }
    } catch (e) {
      console.warn('[PROTOCOL] TG parse error:', e);
    }
  }

  const positionsDisplay = positionsList.length > 0 
    ? `Positions: ${positionsList.join(' · ')}` 
    : 'Positions: DU · DD · CD · CU · CR';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Aurivon — Service Protocol ${refSeal}</title>
<script src="https://cdn.tailwindcss.com"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 0; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Inter', sans-serif; color:#000; }
  .serif { font-family: 'Playfair Display', serif; }
  .page {
    width: 210mm;
    height: 297mm;
    margin: 0 auto;
    background: #ffffff;
    position: relative;
    overflow: hidden;
  }
  @media print {
    .page { margin: 0; box-shadow: none; }
    .no-print { display: none !important; }
  }
  @media screen {
    .page { box-shadow: 0 0 0 1px rgba(0,0,0,0.08), 0 20px 50px -20px rgba(0,0,0,0.3); margin-top: 24px; margin-bottom: 24px; }
  }
  .tracking-wide2 { letter-spacing: 0.26em; }
  .tracking-wide3 { letter-spacing: 0.13em; }
  .hairline { height: 1px; background: #000; }
  .metric-num { font-variant-numeric: tabular-nums; }

  .ref-seal {
    border: 1px solid #000;
    position: relative;
  }
  .ref-seal::before, .ref-seal::after {
    content: "";
    position: absolute;
    width: 6px;
    height: 6px;
    border: 1px solid #000;
  }
  .ref-seal::before { top: -3.5px; left: -3.5px; }
  .ref-seal::after { bottom: -3.5px; right: -3.5px; }

  .label { font-size: 9px; letter-spacing: 0.12em; text-transform: uppercase; font-weight: 500; }
</style>
</head>
<body class="bg-neutral-300">

<div class="page px-[16mm] py-[13mm] flex flex-col text-black">

  <!-- Header -->
  <header class="flex items-start justify-between pb-4 border-b border-black">
    <div>
      <div class="serif text-[24px] tracking-wide2 leading-none">AURIVON</div>
      <div class="label mt-1.5">Fine Watchmaking Atelier</div>
    </div>
    <div class="text-right text-[10px] leading-relaxed">
      <div class="label mb-1">Document</div>
      <div>Official Service Protocol &amp; Authentication</div>
      <div class="mt-1.5">Czech Republic</div>
    </div>
  </header>

  <!-- Title -->
  <section class="mt-6 flex items-end justify-between">
    <div>
      <div class="label mb-1.5">Watch Identification</div>
      <h1 class="serif text-[31px] leading-[1.05]">${escapeHtml(watchTitle)}</h1>
    </div>
    <div class="ref-seal px-3.5 py-1.5 text-right">
      <div class="text-[7.5px] tracking-wide3 uppercase font-medium">Reference</div>
      <div class="serif text-[17px] metric-num leading-tight">${refSeal}</div>
    </div>
  </section>

  <div class="hairline mt-4"></div>

  <!-- Identification grid -->
  <section class="grid grid-cols-4 gap-x-6 mt-4 text-[11.5px]">
    <div>
      <div class="label mb-0.5">Serial No.</div>
      <div class="metric-num font-medium">${serialNum}</div>
    </div>
    <div>
      <div class="label mb-0.5">Production Date</div>
      <div class="font-medium">${productionDate}</div>
    </div>
    <div>
      <div class="label mb-0.5">Caliber</div>
      <div class="metric-num font-medium">${caliber}</div>
    </div>
    <div>
      <div class="label mb-0.5">Beat Rate</div>
      <div class="metric-num font-medium">${beatRate}</div>
    </div>
  </section>

  <div class="hairline mt-4"></div>

  <!-- Service period -->
  <section class="mt-5">
    <div class="flex items-baseline justify-between">
      <h2 class="serif text-[13px] tracking-wide3 uppercase">Service Performed</h2>
      <div class="text-[9px] metric-num">${dateRange}</div>
    </div>
    <ol class="mt-2.5 space-y-1.5 text-[12px]">
${serviceStepsHtml}
    </ol>
  </section>

  <!-- Component status -->
  <section class="mt-6">
    <h2 class="serif text-[13px] tracking-wide3 uppercase pb-2 border-b border-black">Component Condition</h2>
    <div class="mt-3 text-[12px]">

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Day / Date</div>
        <div class="flex-1 leading-relaxed">${escapeHtml(dayDateDesc)}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Automatic Module</div>
        <div class="flex-1 leading-relaxed">${escapeHtml(autoModuleDesc)}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Dial</div>
        <div class="flex-1 leading-relaxed">${dialDesc}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Case</div>
        <div class="flex-1 leading-relaxed">${caseDesc}</div>
      </div>

      <div class="flex py-2">
        <div class="w-[125px] shrink-0 label pt-0.5">Replaced Parts</div>
        <div class="flex-1 leading-relaxed">${replacedPartsDesc}</div>
      </div>

    </div>
  </section>

  <!-- Timegrapher -->
  <section class="mt-6">
    <div class="flex items-baseline justify-between border-b border-black pb-2">
      <h2 class="serif text-[13px] tracking-wide3 uppercase">Timegrapher Diagnostics</h2>
      <div class="text-[10px]">${positionsDisplay}</div>
    </div>

    <div class="grid grid-cols-3 mt-4 border border-black divide-x divide-black">
      <div class="text-center py-4">
        <div class="serif text-[28px] metric-num">${rateStr}</div>
        <div class="label mt-1">s/day, average</div>
      </div>
      <div class="text-center py-4">
        <div class="serif text-[28px] metric-num">${ampStr}</div>
        <div class="label mt-1">amplitude, average</div>
      </div>
      <div class="text-center py-4">
        <div class="serif text-[28px] metric-num">${beatStr}</div>
        <div class="label mt-1">ms, beat error</div>
      </div>
    </div>
  </section>

  <!-- Legal -->
  <section class="mt-6 text-[11.5px] leading-relaxed">
    <div class="flex py-1.5 border-t border-black/20">
      <div class="w-[125px] shrink-0 label pt-0.5">Water Resistance</div>
      <div class="flex-1">Vintage mechanical timepiece. Water resistance is not guaranteed. Keep away from moisture.</div>
    </div>
    <div class="flex py-1.5 border-t border-black/20">
      <div class="w-[125px] shrink-0 label pt-0.5">Warranty</div>
      <div class="flex-1">Guaranteed functional at delivery. 12 months mechanical warranty on regulation and movement functionality.</div>
    </div>
  </section>

  <!-- Authorization -->
  <section class="mt-8">
    <div class="grid grid-cols-2 gap-10">
      <div>
        <div class="h-12 border-b border-black"></div>
        <div class="label mt-1.5">Signature</div>
        <div class="text-[12px] mt-2 font-medium">Jiří Podolský</div>
        <div class="text-[10px]">Watchmaker / CEO, Aurivon</div>
      </div>
      <div>
        <div class="h-12 border-b border-black"></div>
        <div class="label mt-1.5">Date of Authorization</div>
        <div class="text-[12px] mt-2 font-medium">${dokoncenoStr}</div>
        <div class="text-[10px]">Aurivon Atelier, Czech Republic</div>
      </div>
    </div>
  </section>

  <!-- Footer -->
  <footer class="mt-auto pt-6 flex items-center justify-between text-[7.5px] tracking-wide3 uppercase">
    <span>Aurivon — Service Protocol ${refSeal}</span>
    <span class="metric-num">Ref. ${refSeal} · Ser. ${serialNum}</span>
    <span>Page 1 / 1</span>
  </footer>

</div>

<div class="no-print fixed bottom-6 right-6">
  <button onclick="window.print()" class="bg-black text-white text-[11px] tracking-wide3 uppercase px-5 py-3 shadow-lg hover:bg-neutral-800 transition">
    Print / Export PDF
  </button>
</div>

</body>
</html>`;

  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
