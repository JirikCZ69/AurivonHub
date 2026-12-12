'use client';
import { useEffect, useRef } from 'react';
import { drawLoop, fitCanvas, niceStep, tgBus } from './bus';

/** Vývoj chodu (nahoře) a amplitudy (dole) za posledních ~10 minut, 1 bod za sekundu. */
export function HistoryChart({ minutes = 10, label }: { minutes?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return drawLoop(canvas, () => tgBus.historyVer, c => {
      const fit = fitCanvas(canvas);
      if (!fit) return;
      const { ctx, w, h } = fit;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const hist = tgBus.history;
      if (hist.length < 2) {
        ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('Graf vývoje se plní každou sekundu', w / 2, h / 2);
        return;
      }
      const tEnd = hist[hist.length - 1].t, tStart = tEnd - minutes * 60;
      const pts = hist.filter(p => p.t >= tStart);
      const padL = 40, padR = 8, gap = 10, padB = 16;
      const chartH = (h - padB - gap) / 2;
      const X = (t: number) => padL + ((t - tStart) / (tEnd - tStart || 1)) * (w - padL - padR);

      const panel = (top: number, key: 'rate' | 'amplitude', color: string, name: string, unit: string, centerZero: boolean) => {
        const vals = pts.map(p => p[key]).filter((v): v is number => v != null && Number.isFinite(v));
        let lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
        if (centerZero) { const m = Math.max(5, Math.abs(lo), Math.abs(hi)) * 1.15; lo = -m; hi = m; }
        else { const pad = Math.max(10, (hi - lo) * 0.15); lo -= pad; hi += pad; }
        const Y = (v: number) => top + chartH - ((v - lo) / (hi - lo || 1)) * chartH;
        ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = c.text;
        const step = niceStep(hi - lo, 4);
        for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
          const y = Math.round(Y(v)) + 0.5;
          ctx.strokeStyle = Math.abs(v) < 1e-9 && centerZero ? c.grid : c.soft;
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.fillText(`${+v.toFixed(1)}`, padL - 4, y);
        }
        ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
        let pen = false;
        for (const p of pts) {
          const v = p[key];
          if (v == null || !Number.isFinite(v)) { pen = false; continue; }
          if (!pen) ctx.moveTo(X(p.t), Y(v)); else ctx.lineTo(X(p.t), Y(v));
          pen = true;
        }
        ctx.stroke(); ctx.lineWidth = 1;
        ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(`${name} (${unit})`, padL + 4, top + 2);
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      };
      panel(0, 'rate', c.line, 'Chod', 's/d', true);
      panel(chartH + gap, 'amplitude', c.tic, 'Amplituda', '°', false);

      ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (let m = 0; m <= minutes; m += minutes <= 10 ? 2 : 5) ctx.fillText(m === 0 ? 'teď' : `−${m} min`, X(tEnd - m * 60), h - padB + 4);
    });
  }, [minutes]);

  return <canvas ref={ref} role="img" aria-label={label} className="block w-full h-full" />;
}
