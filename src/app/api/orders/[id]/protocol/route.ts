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

function detectBeatRate(kalibr: string | null | undefined): string {
  if (!kalibr) return '28,800 bph';
  const k = kalibr.toLowerCase();
  if (k.includes('36000') || k.includes('4520') || k.includes('6159') || k.includes('el primero')) {
    return '36,000 bph';
  }
  if (k.includes('7s26') || k.includes('nh35') || k.includes('4r36') || k.includes('7009') || k.includes('6309') || k.includes('18000') || k.includes('66.') || k.includes('68.')) {
    return '21,600 bph';
  }
  return '28,800 bph';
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
  const model = (order.model || '').trim();
  
  let watchTitle = brand ? `${brand} ${model}`.trim() : (model || 'Aurivon Atelier Timepiece');
  if (brand && model && model.toLowerCase().startsWith(brand.toLowerCase())) {
    watchTitle = model;
  }

  // Extract reference
  let refCode = model;
  const refMatch = model.match(/[0-9A-Za-z]+[-/][0-9A-Za-z]+/);
  if (refMatch) {
    refCode = refMatch[0];
  } else if (!refCode || refCode.length > 16) {
    refCode = order.kalibr ? `Cal. ${order.kalibr}` : `#${order.id}`;
  }
  const refSeal = escapeHtml(refCode).replace(/-/g, '&#8209;');
  
  // 2. Identification Grid
  const serialNum = escapeHtml(order.serial_number || 'N/A');
  const productionDate = order.prijato_kdy 
    ? new Date(order.prijato_kdy).toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' })
    : 'Neuvedeno';
  const caliber = escapeHtml(order.kalibr || 'Originální kalibr');
  const beatRate = detectBeatRate(order.kalibr);

  // 3. Service Period & Performed steps
  const prijatoStr = formatDate(order.prijato_kdy);
  const dokoncenoStr = formatDate(order.dokonceno_kdy || new Date());
  const dateRange = `${prijatoStr} — ${dokoncenoStr}`;

  // Roman numerals for service steps
  const romanNumerals = ['I.', 'II.', 'III.', 'IV.', 'V.', 'VI.', 'VII.'];
  const steps: string[] = [
    'Kompletní demontáž kalibru na jednotlivé komponenty, hloubkové chemické a ultrazvukové čištění.',
    'Inspekce opotřebení ložiskových kamenů, čepů a součástí krokového mechanismu.'
  ];

  if (order.diagnostika && order.diagnostika.trim().length > 3) {
    const rawParts = order.diagnostika
      .split(/[\n;\.]+/)
      .map(s => s.trim())
      .filter(s => s.length > 3);
    
    if (rawParts.length > 0) {
      rawParts.slice(0, 3).forEach(part => {
        steps.push(part.endsWith('.') ? part : `${part}.`);
      });
    }
  }

  steps.push('Aplikace syntetických hodinářských lubrikantů Moebius dle švýcarských norem.');
  steps.push('Dynamická regulace setrvačky a stabilizace chodu napříč měřenými polohami.');

  const serviceStepsHtml = steps.map((step, idx) => `
      <li class="flex">
        <span class="serif italic w-6 shrink-0">${romanNumerals[idx] || (idx + 1) + '.'}</span>
        <span>${escapeHtml(step)}</span>
      </li>`).join('\n');

  // 4. Component Condition
  // Row 1: Movement & Functions
  const isAuto = (order.kalibr || '').toLowerCase().includes('auto') || (order.model || '').toLowerCase().includes('auto');
  const dayDateDesc = `Kalibr ${caliber} po kompletní revizi. Natahovací a seřizovací mechanismus plně funkční, stabilní křivka kmitu.`;
  
  // Row 2: Automatic / Manual winding module
  const autoModuleDesc = isAuto
    ? 'Automatický nátahový modul: reverzní kola, rotorové ložisko a soukolí nátahu plně funkční a promazané.'
    : 'Nátahové ústrojí: natahovací hřídel, pérovník a zubové převody v optimálním záběru, plynulý chod.';

  // Row 3: Dial & Hands
  let dialDesc = 'Původní nerestaurovaný číselník v čistém stavu, indexy a tisk intaktní.';
  if (order.eshop_cifernik_cs && order.eshop_cifernik_cs.trim()) {
    dialDesc = escapeHtml(order.eshop_cifernik_cs);
  } else if (order.audit_cifernik) {
    dialDesc = 'Původní číselník zachován pro autenticitu; přirozená dobová patina přítomna.';
  }
  if (order.audit_lumi) {
    dialDesc += ' Luminiscenční vrstva zachována v původním stavu.';
  }

  // Row 4: Case & Crystal
  const caseMat = escapeHtml(order.material_pouzdra || 'Ocelové pouzdro');
  let caseDesc = `${caseMat}. Vyčištěno ultrazvukem, fazety a linie pouzdra zachovány.`;
  if (order.audit_vlasecnice || order.audit_vrypy) {
    caseDesc = `${caseMat}. Původní geometrie s autentickými mikro-stopami nošení zachována bez nadměrného ubírání materiálu.`;
  }
  if (order.audit_sklo) {
    caseDesc += ' Sklíčko nese autentické dobové stopy.';
  } else {
    caseDesc += ' Sklíčko čisté, bez vrypů.';
  }

  // Row 5: Replaced Parts & Accessories
  let replacedPartsDesc = 'Žádné díly nebylo nutné měnit. Všechny originální součástky zachovány pro autenticitu.';
  if (order.dily && order.dily.length > 0) {
    replacedPartsDesc = order.dily.map(d => `${d.dil?.nazev || 'Součástka'}${d.mnozstvi > 1 ? ` (${d.mnozstvi} ks)` : ''}`).join(', ');
  } else if (order.chybejici_dily && order.chybejici_dily.trim()) {
    replacedPartsDesc = escapeHtml(order.chybejici_dily);
  }

  // Accessories notes
  const accessoriesList = [
    order.prisl_tah && 'ocelový tah',
    order.prisl_kuze && 'kožený řemen',
    order.prisl_pryz && 'pryžový řemen',
    order.prisl_spona && 'orig. spona',
    order.prisl_box && 'box',
    order.prisl_papiry && 'papíry/karta',
    order.prisl_jine
  ].filter(Boolean);

  if (accessoriesList.length > 0) {
    replacedPartsDesc += ` (Příslušenství: ${accessoriesList.join(', ')})`;
  }

  // 5. Timegrapher Diagnostics
  let rateStr = '—';
  let ampStr = '—';
  let beatStr = '—';
  let positionsList: string[] = [];

  const tgSource = order.timegrapher_out || order.timegrapher_in;
  if (tgSource) {
    try {
      const tg = typeof tgSource === 'string' ? JSON.parse(tgSource) : tgSource;
      const allPos = ['DU', 'DD', 'CL', 'CR', 'CU', 'CD'];
      const measured = allPos.map(pos => {
        const e = tg[pos];
        if (!e) return null;
        const dStr = String(e.d ?? '').replace(',', '.').trim();
        const aStr = String(e.a ?? '').replace(',', '.').trim();
        const bStr = String(e.b ?? '').replace(',', '.').trim();
        if (!dStr && !aStr && !bStr) return null;

        const d = parseFloat(dStr);
        const a = parseFloat(aStr);
        const b = parseFloat(bStr);
        return { 
          pos, 
          d: isNaN(d) ? 0 : d, 
          a: isNaN(a) ? 0 : a, 
          b: isNaN(b) ? 0 : b 
        };
      }).filter(Boolean) as { pos: string; d: number; a: number; b: number }[];

      if (measured.length > 0) {
        positionsList = measured.map(m => m.pos);
        const avgD = measured.reduce((acc, m) => acc + m.d, 0) / measured.length;
        const avgA = measured.reduce((acc, m) => acc + m.a, 0) / measured.length;
        const maxB = Math.max(...measured.map(m => m.b));

        rateStr = (avgD > 0 ? '+' : '') + avgD.toFixed(1);
        ampStr = `${Math.round(avgA)}°`;
        beatStr = maxB.toFixed(2);
      }
    } catch {}
  }

  const positionsDisplay = positionsList.length > 0 
    ? `Positions: ${positionsList.join(' · ')}` 
    : 'Positions: Standard Swiss Benchmark';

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
      <div>Zákazník: <span class="font-medium">${escapeHtml(order.zakaznik?.jmeno || 'Ateliérový servis')}</span></div>
      <div class="mt-0.5 text-[9px] text-neutral-600">Czech Republic</div>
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
        <div class="w-[125px] shrink-0 label pt-0.5">Movement &amp; Train</div>
        <div class="flex-1 leading-relaxed">${dayDateDesc}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Winding System</div>
        <div class="flex-1 leading-relaxed">${autoModuleDesc}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Dial &amp; Hands</div>
        <div class="flex-1 leading-relaxed">${dialDesc}</div>
      </div>

      <div class="flex py-2 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Case &amp; Crystal</div>
        <div class="flex-1 leading-relaxed">${caseDesc}</div>
      </div>

      <div class="flex py-2">
        <div class="w-[125px] shrink-0 label pt-0.5">Components &amp; Parts</div>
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
      <div class="flex-1">Mechanické / vintage hodinky. Vodotěsnost u historických kalibrů není garantována; chraňte před vniknutím vlhkosti a vody.</div>
    </div>
    <div class="flex py-1.5 border-t border-black/20">
      <div class="w-[125px] shrink-0 label pt-0.5">Warranty</div>
      <div class="flex-1">Záruka 12 měsíců na mechanickou funkčnost kalibru a stabilitu regulace dle servisních podmínek Aurivon Atelier.</div>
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
    <span>Aurivon — Service Protocol #${order.id}</span>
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
