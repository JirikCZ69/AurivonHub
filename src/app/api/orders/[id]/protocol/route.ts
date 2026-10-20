import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import path from 'path';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  
  const order = await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { zakaznik: true }
  });
  if (!order) return new NextResponse('Order not found', { status: 404 });
  
  const title = `${order.znacka || ''} ${order.model || ''}`.trim() || 'Unknown Watch';
  const reference = order.model || 'N/A';
  const serial = order.serial_number || 'N/A';
  const year = 'N/A'; // No year in DB
  const caliber = order.kalibr || 'N/A';
  const beatRate = 'N/A';
  
  const prijato = order.prijato_kdy ? new Date(order.prijato_kdy).toLocaleDateString('cs-CZ') : 'N/A';
  const dokonceno = order.dokonceno_kdy ? new Date(order.dokonceno_kdy).toLocaleDateString('cs-CZ') : new Date().toLocaleDateString('cs-CZ');
  const dateRange = `${prijato} — ${dokonceno}`;
  
  let meanRate = 'N/A';
  let meanAmp = 'N/A';
  let beatError = 'N/A';
  let measuredStr = '5 Positions';
  let serviceStr = 'Regulation across five positions.';
  
  
  if (order.timegrapher_in) {
    try {
      const tg = JSON.parse(order.timegrapher_in);
      const positions = ['DU', 'DD', 'CL', 'CR', 'CU', 'CD'];
      
      const parsed = positions.map(pos => {
        const e = tg[pos];
        if (!e) return null;
        return {
          odchylka: parseFloat(String(e.d).replace(',', '.')),
          amplituda: parseFloat(String(e.a).replace(',', '.')),
          beat_error: parseFloat(String(e.b).replace(',', '.'))
        };
      }).filter(e => e !== null && !isNaN(e.odchylka) && !isNaN(e.amplituda) && !isNaN(e.beat_error));
      
      
      let measuredPosNames: string[] = [];
      positions.forEach(pos => {
        const e = tg[pos];
        if (e && e.d !== '' && e.a !== '' && e.b !== '') measuredPosNames.push(pos);
      });
      measuredStr = measuredPosNames.length > 0 ? `${measuredPosNames.join(', ')} (${measuredPosNames.length} Positions)` : 'N/A';
      serviceStr = measuredPosNames.length > 0 ? `Regulation across ${measuredPosNames.length} positions (${measuredPosNames.join(', ')}).` : 'Regulation across five positions.';

      if (parsed.length > 0) {

        const sumOdchylka = parsed.reduce((sum, e) => sum + (e?.odchylka || 0), 0);
        const sumAmplituda = parsed.reduce((sum, e) => sum + (e?.amplituda || 0), 0);
        const avgOdchylka = sumOdchylka / parsed.length;
        const avgAmplituda = sumAmplituda / parsed.length;
        const maxBeat = Math.max(...parsed.map(e => e?.beat_error || 0));
        
        meanRate = (avgOdchylka > 0 ? '+' : '') + avgOdchylka.toFixed(1);
        meanAmp = String(Math.round(avgAmplituda));
        beatError = maxBeat.toFixed(2);
      }
    } catch (e) {}
  }


  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Aurivon — Service Protocol 5626-7000</title>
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
  .metric-num { font-variant-numeric: lining-nums tabular-nums; }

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

<div class="page px-[16mm] py-[11mm] flex flex-col text-black">

  <!-- Header -->
  <header class="flex items-start justify-between pb-3 border-b border-black">
    <div>
      <div class="serif text-[24px] tracking-wide2 leading-none">AURIVON</div>
      <div class="label mt-1.5">Precision in motion</div>
    </div>
    <div class="text-right text-[10px] leading-relaxed">
      <div class="label mb-1">Document</div>
      <div>Official Service Protocol &amp; Authentication</div>
      <div class="mt-1.5">Czech Republic</div>
    </div>
  </header>

  <!-- Title -->
  <section class="mt-5 flex items-end justify-between">
    <div>
      <div class="label mb-1.5">Watch Identification</div>
      <h1 class="serif text-[29px] leading-[1.05]">${title}</h1>
    </div>
    <div class="ref-seal px-3.5 py-1.5 text-right">
      <div class="text-[7.5px] tracking-wide3 uppercase font-medium">Reference</div>
      <div class="serif text-[17px] metric-num leading-tight">${reference}</div>
    </div>
  </section>

  <div class="hairline mt-3.5"></div>

  <!-- Identification grid -->
  <section class="grid grid-cols-4 gap-x-6 mt-3.5 text-[11.5px]">
    <div>
      <div class="label mb-0.5">Serial No.</div>
      <div class="metric-num font-medium">${serial}</div>
    </div>
    <div>
      <div class="label mb-0.5">Production Date</div>
      <div class="font-medium">${year}</div>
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

  <div class="hairline mt-3.5"></div>

  <!-- Service period -->
  <section class="mt-4">
    <div class="flex items-baseline justify-between">
      <h2 class="serif text-[12.5px] tracking-wide3 uppercase">Service Performed</h2>
      <div class="text-[9px] metric-num">${dateRange}</div>
    </div>
    <ol class="mt-2 space-y-1 text-[11.5px]">
      <li class="flex">
        <span class="serif italic w-6 shrink-0">I.</span>
        <span>Complete movement disassembly, ultrasonic cleaning, and reassembly.</span>
      </li>
      <li class="flex">
        <span class="serif italic w-6 shrink-0">II.</span>
        <span>${serviceStr}</span>
      </li>
      <li class="flex">
        <span class="serif italic w-6 shrink-0">III.</span>
        <span>Case polished to restore sharp lines and finish.</span>
      </li>
      <li class="flex">
        <span class="serif italic w-6 shrink-0">IV.</span>
        <span>Crystal replaced (original scratched crystal retained as spare).</span>
      </li>
    </ol>
  </section>

  <!-- Component status -->
  <section class="mt-5">
    <h2 class="serif text-[12.5px] tracking-wide3 uppercase pb-1.5 border-b border-black">Component Condition</h2>
    <div class="mt-2.5 text-[11.5px]">

      <div class="flex py-1.5 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Day / Date</div>
        <div class="flex-1 leading-snug">Mechanism cycles and sets correctly; quickset operational. Original date disc preserved for authenticity (print 16–20 missing).</div>
      </div>

      <div class="flex py-1.5 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Automatic Module</div>
        <div class="flex-1 leading-snug">Functional. First reversing wheel and winding train optimal.</div>
      </div>

      <div class="flex py-1.5 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Dial</div>
        <div class="flex-1 leading-snug">Original, unrefinished. Authentic moisture patina present.</div>
      </div>

      <div class="flex py-1.5 border-b border-black/20">
        <div class="w-[125px] shrink-0 label pt-0.5">Case</div>
        <div class="flex-1 leading-snug">Polished. Presents cleanly with sharp lines.</div>
      </div>

      <div class="flex py-1.5">
        <div class="w-[125px] shrink-0 label pt-0.5">Replaced Parts</div>
        <div class="flex-1 leading-snug">Crystal (original scratched crystal included as spare).</div>
      </div>

    </div>
  </section>

  <!-- Timegrapher -->
  <section class="mt-5">
    <div class="flex items-baseline justify-between border-b border-black pb-1.5">
      <h2 class="serif text-[12.5px] tracking-wide3 uppercase">Timegrapher Diagnostics</h2>
      <div class="text-[10px] uppercase font-semibold">${measuredStr}</div>
    </div>

    <div class="grid grid-cols-3 mt-3 border border-black divide-x divide-black">
      <div class="text-center py-3">
        <div class="text-[25px] font-medium metric-num tracking-tight">${meanRate}</div>
        <div class="label mt-1">s/day, average</div>
      </div>
      <div class="text-center py-3">
        <div class="text-[25px] font-medium metric-num tracking-tight">${meanAmp}°</div>
        <div class="label mt-1">amplitude, average</div>
      </div>
      <div class="text-center py-3">
        <div class="text-[25px] font-medium metric-num tracking-tight">${beatError}</div>
        <div class="label mt-1">ms, beat error</div>
      </div>
    </div>
  </section>

  <!-- Legal -->
  <section class="mt-5 text-[11.5px] leading-snug">
    <div class="flex py-1 border-t border-black/20">
      <div class="w-[125px] shrink-0 label pt-0.5">Water Resistance</div>
      <div class="flex-1">Vintage mechanical timepiece. Water resistance is not guaranteed. Keep away from moisture.</div>
    </div>
    <div class="flex py-1 border-t border-black/20">
      <div class="w-[125px] shrink-0 label pt-0.5">Warranty</div>
      <div class="flex-1">Sold as-is. Guaranteed functional at delivery.</div>
    </div>
  </section>

  <!-- Authorization -->
  <section class="mt-6">
    <div class="grid grid-cols-2 gap-10">
      <div>
        <div class="h-10 border-b border-black"></div>
        <div class="label mt-1.5">Signature</div>
        <div class="text-[12px] mt-2 font-medium">Jiří Podolský</div>
        <div class="text-[10px]">Watchmaker / CEO, Aurivon</div>
      </div>
      <div>
        <div class="h-10 border-b border-black"></div>
        <div class="label mt-1.5">Date of Authorization</div>
      </div>
    </div>
  </section>

  <!-- Footer -->
  <footer class="mt-auto pt-5 flex items-center justify-between text-[7.5px] tracking-wide3 uppercase">
    <span>Aurivon — Service Protocol</span>
    <span class="metric-num">Ref. ${reference} · Ser. ${serial}</span>
    <span>Page 1 / 1</span>
  </footer>
</div>

<div class="no-print fixed bottom-6 right-6">
  <button onclick="window.print()" class="bg-black text-white text-[11px] tracking-wide3 uppercase px-5 py-3 shadow-lg hover:bg-neutral-800 transition">
    Print / Export PDF
  </button>
</div>

<script>window.onload = () => setTimeout(() => window.print(), 500);</script></body>
</html>`;

  // Actually use string replace on the static template string to safely inject variables
  // Since we replaced the hardcoded values with {var{'}'} earlier, we can do it safely.
  let finalHtml = html
    .replace(/\$\{title\}/g, title)
    .replace(/\$\{reference\}/g, reference)
    .replace(/\$\{serial\}/g, serial)
    .replace(/\$\{year\}/g, year)
    .replace(/\$\{caliber\}/g, caliber)
    .replace(/\$\{beatRate\}/g, beatRate)
    .replace(/\$\{dateRange\}/g, dateRange)
    .replace(/\$\{meanRate\}/g, meanRate)
    .replace(/\$\{meanAmp\}/g, meanAmp)
    .replace(/\$\{beatError\}/g, beatError)
    .replace(/\$\{serviceStr\}/g, serviceStr)
    .replace(/\$\{measuredStr\}/g, measuredStr);

  return new NextResponse(finalHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
