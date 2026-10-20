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

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = parseInt(id, 10);
  
  if (isNaN(orderId)) {
    return new NextResponse('Neplatné ID zakázky', { status: 400 });
  }

  const order = await prisma.zakazka.findUnique({
    where: { id: orderId },
    include: { zakaznik: true }
  });
  
  if (!order) {
    return new NextResponse('Zakázka nenalezena', { status: 404 });
  }
  
  const title = escapeHtml(`${order.znacka || ''} ${order.model || ''}`.trim() || 'Hodinky');
  const brand = escapeHtml(order.znacka || 'Neuvedeno');
  const reference = escapeHtml(order.model || 'N/A');
  const serial = escapeHtml(order.serial_number || 'Neuvedeno');
  const caliber = escapeHtml(order.kalibr || 'Originální');
  const caseMaterial = escapeHtml(order.material_pouzdra || 'Ocel');
  const customerName = escapeHtml(order.zakaznik?.jmeno || 'Vážený zákazník');
  
  const prijato = order.prijato_kdy ? new Date(order.prijato_kdy).toLocaleDateString('cs-CZ') : 'N/A';
  const dokonceno = order.dokonceno_kdy ? new Date(order.dokonceno_kdy).toLocaleDateString('cs-CZ') : new Date().toLocaleDateString('cs-CZ');
  const dateRange = `${prijato} — ${dokonceno}`;
  
  let meanRate = '—';
  let meanAmp = '—';
  let beatError = '—';
  let measuredCount = 0;
  
  const tgSource = order.timegrapher_out || order.timegrapher_in;
  if (tgSource) {
    try {
      const tg = typeof tgSource === 'string' ? JSON.parse(tgSource) : tgSource;
      const positions = ['DU', 'DD', 'CL', 'CR', 'CU', 'CD'];
      
      const parsed = positions.map(pos => {
        const e = tg[pos];
        if (!e) return null;
        const d = parseFloat(String(e.d).replace(',', '.'));
        const a = parseFloat(String(e.a).replace(',', '.'));
        const b = parseFloat(String(e.b).replace(',', '.'));
        if (isNaN(d) && isNaN(a) && isNaN(b)) return null;
        return {
          odchylka: isNaN(d) ? 0 : d,
          amplituda: isNaN(a) ? 0 : a,
          beat_error: isNaN(b) ? 0 : b
        };
      }).filter(Boolean) as { odchylka: number; amplituda: number; beat_error: number }[];
      
      measuredCount = parsed.length;

      if (parsed.length > 0) {
        const sumOdchylka = parsed.reduce((sum, e) => sum + e.odchylka, 0);
        const sumAmplituda = parsed.reduce((sum, e) => sum + e.amplituda, 0);
        const avgOdchylka = sumOdchylka / parsed.length;
        const avgAmplituda = sumAmplituda / parsed.length;
        const maxBeat = Math.max(...parsed.map(e => e.beat_error));
        
        meanRate = (avgOdchylka > 0 ? '+' : '') + avgOdchylka.toFixed(1) + ' s/d';
        meanAmp = String(Math.round(avgAmplituda)) + '°';
        beatError = maxBeat.toFixed(2) + ' ms';
      }
    } catch (e) {}
  }

  const diagnosticsText = escapeHtml(
    order.diagnostika || 
    'Kompletní demontáž kalibru, ultrazvukové čištění součástí, inspekce čepů a ložisek, lubrikace syntetickými švýcarskými mazivy a precizní dynamická regulace setrvačky.'
  );

  const partsText = escapeHtml(order.chybejici_dily || 'Žádné nahrazené díly');

  const html = `<!DOCTYPE html>
<html lang="cs">
<head>
<meta charset="UTF-8">
<title>Aurivon Atelier — Protokol #${order.id} (${title})</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #111827;
    background: #e5e7eb;
    -webkit-font-smoothing: antialiased;
  }
  .page {
    width: 210mm;
    min-height: 297mm;
    margin: 20px auto;
    background: #ffffff;
    padding: 16mm 18mm;
    position: relative;
    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
    display: flex;
    flex-direction: column;
  }
  @media print {
    body { background: #ffffff; }
    .page { margin: 0; box-shadow: none; width: 100%; min-height: 100vh; padding: 14mm 16mm; }
    .no-print { display: none !important; }
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding-bottom: 14px;
    border-bottom: 2px solid #111827;
  }
  .brand {
    font-size: 24px;
    font-weight: 800;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    color: #000;
  }
  .subbrand {
    font-size: 9px;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: #6b7280;
    margin-top: 4px;
  }
  .doc-meta {
    text-align: right;
    font-size: 10px;
    line-height: 1.5;
    color: #4b5563;
  }
  .doc-title {
    font-weight: 700;
    color: #111827;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .title-section {
    margin-top: 20px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
  }
  .watch-title {
    font-size: 26px;
    font-weight: 700;
    margin: 0;
    color: #111827;
  }
  .badge-ref {
    border: 1px solid #111827;
    padding: 6px 12px;
    text-align: right;
  }
  .badge-ref .ref-label {
    font-size: 8px;
    text-transform: uppercase;
    letter-spacing: 0.15em;
    color: #6b7280;
  }
  .badge-ref .ref-val {
    font-size: 14px;
    font-weight: 700;
    font-family: monospace;
  }
  .hairline {
    height: 1px;
    background: #e5e7eb;
    margin: 16px 0;
  }
  .grid-4 {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    font-size: 11px;
  }
  .label {
    font-size: 8.5px;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: #6b7280;
    margin-bottom: 3px;
    font-weight: 600;
  }
  .val {
    font-weight: 600;
    color: #111827;
  }
  .section-heading {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.15em;
    color: #111827;
    padding-bottom: 6px;
    border-bottom: 1px solid #111827;
    margin-top: 22px;
    margin-bottom: 10px;
  }
  .steps-list {
    margin: 0;
    padding-left: 18px;
    font-size: 11px;
    line-height: 1.6;
    color: #374151;
  }
  .tg-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border: 1px solid #111827;
    margin-top: 10px;
  }
  .tg-cell {
    padding: 12px;
    text-align: center;
    border-right: 1px solid #111827;
  }
  .tg-cell:last-child {
    border-right: none;
  }
  .tg-val {
    font-size: 20px;
    font-weight: 700;
    font-family: monospace;
    color: #111827;
  }
  .tg-lbl {
    font-size: 8.5px;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: #6b7280;
    margin-top: 4px;
  }
  .footer-sig {
    margin-top: auto;
    padding-top: 24px;
  }
  .sig-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 40px;
  }
  .sig-line {
    border-bottom: 1px solid #111827;
    height: 35px;
    margin-bottom: 6px;
  }
  .protocol-footer {
    display: flex;
    justify-content: space-between;
    font-size: 8px;
    text-transform: uppercase;
    letter-spacing: 0.15em;
    color: #9ca3af;
    margin-top: 20px;
    padding-top: 10px;
    border-top: 1px solid #e5e7eb;
  }
  .print-btn {
    position: fixed;
    bottom: 24px;
    right: 24px;
    background: #111827;
    color: #ffffff;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.15em;
    padding: 12px 24px;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(0,0,0,0.25);
    transition: background 0.2s;
  }
  .print-btn:hover {
    background: #000000;
  }
</style>
</head>
<body>

<div class="page">
  <!-- Header -->
  <div class="header">
    <div>
      <div class="brand">AURIVON</div>
      <div class="subbrand">Atelier de Haute Horlogerie</div>
    </div>
    <div class="doc-meta">
      <div class="doc-title">Servisní Protokol &amp; Certifikát</div>
      <div>Zakázka #${order.id}</div>
      <div>Česká republika</div>
    </div>
  </div>

  <!-- Title -->
  <div class="title-section">
    <div>
      <div class="label">Identifikace hodinek</div>
      <h1 class="watch-title">${title}</h1>
    </div>
    <div class="badge-ref">
      <div class="ref-label">Reference / Model</div>
      <div class="ref-val">${reference}</div>
    </div>
  </div>

  <div class="hairline"></div>

  <!-- Specs Grid -->
  <div class="grid-4">
    <div>
      <div class="label">Výrobní číslo</div>
      <div class="val">${serial}</div>
    </div>
    <div>
      <div class="label">Kalibr</div>
      <div class="val">${caliber}</div>
    </div>
    <div>
      <div class="label">Materiál</div>
      <div class="val">${caseMaterial}</div>
    </div>
    <div>
      <div class="label">Zákazník</div>
      <div class="val">${customerName}</div>
    </div>
  </div>

  <div class="hairline"></div>

  <!-- Service Details -->
  <div class="section-heading">Provedené servisní úkony • ${dateRange}</div>
  <ol class="steps-list">
    <li>Kompletní rozebrání strojku na jednotlivé komponenty.</li>
    <li>Hloubkové chemické a ultrazvukové čištění všech dílů ve specializovaných lázních.</li>
    <li>Kontrola opotřebení čepů, ložiskových kamenů a krokového ústrojí.</li>
    <li>Montáž kalibru s aplikací syntetických lubrikantů Moebius dle švýcarských norem.</li>
    <li>Regulace setrvačky, seřízení souměrnosti kyvu a zkouška rezervy chodu.</li>
  </ol>

  <!-- Diagnostics Note -->
  <div class="section-heading">Diagnostika a stav při předání</div>
  <div style="font-size: 11px; line-height: 1.5; color: #374151;">
    ${diagnosticsText}
  </div>

  ${order.chybejici_dily ? `
  <div class="section-heading">Instalované komponenty</div>
  <div style="font-size: 11px; line-height: 1.5; color: #374151;">
    ${partsText}
  </div>
  ` : ''}

  <!-- Timegrapher Diagnostics -->
  <div class="section-heading">Diagnostika chodu (Timegrapher ${measuredCount > 0 ? `• ${measuredCount} poloh` : ''})</div>
  <div class="tg-grid">
    <div class="tg-cell">
      <div class="tg-val">${meanRate}</div>
      <div class="tg-lbl">Průměrná odchylka</div>
    </div>
    <div class="tg-cell">
      <div class="tg-val">${meanAmp}</div>
      <div class="tg-lbl">Amplituda</div>
    </div>
    <div class="tg-cell">
      <div class="tg-val">${beatError}</div>
      <div class="tg-lbl">Kulhavost (Beat error)</div>
    </div>
  </div>

  <!-- Signatures -->
  <div class="footer-sig">
    <div class="sig-grid">
      <div>
        <div class="sig-line"></div>
        <div class="label">Hodinář / Autorizace</div>
        <div style="font-size: 11px; font-weight: 600;">Jiří Podolský</div>
        <div style="font-size: 9px; color: #6b7280;">Aurivon Atelier</div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="label">Datum vystavení</div>
        <div style="font-size: 11px; font-weight: 600;">${dokonceno}</div>
      </div>
    </div>
  </div>

  <!-- Footer -->
  <div class="protocol-footer">
    <span>Aurivon Atelier • Servisní protokol #${order.id}</span>
    <span>Ref. ${reference} • Výr. č. ${serial}</span>
    <span>Originální certifikát</span>
  </div>
</div>

<div class="no-print">
  <button class="print-btn" onclick="window.print()">Vytisknout protokol</button>
</div>

</body>
</html>`;

  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
