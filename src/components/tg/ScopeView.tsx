'use client';
import { useEffect, useRef } from 'react';
import { drawLoop, fitCanvas, niceStep, tgBus } from './bus';
import type { TgMarks, TgScope } from './types';

const DB_MIN = -60;

/**
 * Osciloskop průměrného úderu: obálka tiku a toku v dB (0 = špička), osa 0 ms = střed zdvihu.
 * Značky: odjištění / impuls / dopad a závorka s dobou zdvihu — z ní jádro počítá amplitudu,
 * takže hodinář hned vidí, jestli jádro chytilo správné zvuky.
 */
export function ScopeView({ overlay, staticScope, label }: { overlay: boolean; staticScope?: TgScope | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const source = () => (staticScope !== undefined ? staticScope : tgBus.scope);
    return drawLoop(canvas, () => (staticScope !== undefined ? 1 : tgBus.scopeVer), c => {
      const fit = fitCanvas(canvas);
      if (!fit) return;
      const { ctx, w, h } = fit;
      const scope = source();
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      if (!scope || (!scope.tic?.length && !scope.toc?.length)) {
        ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('Osciloskop se ukáže po zachycení úderů', w / 2, h / 2);
        return;
      }
      const n = Math.max(scope.tic?.length ?? 0, scope.toc?.length ?? 0);
      const x0 = scope.startMs, x1 = scope.startMs + scope.stepMs * (n - 1);
      const padL = 34, padR = 8, padB = 18;
      const rows = overlay ? [{ key: 'both' as const }] : [{ key: 'tic' as const }, { key: 'toc' as const }];
      const rowH = (h - padB - 4) / rows.length;
      const X = (ms: number) => padL + ((ms - x0) / (x1 - x0 || 1)) * (w - padL - padR);

      rows.forEach((row, ri) => {
        const top = 4 + ri * rowH, bottom = top + rowH - (ri < rows.length - 1 ? 8 : 0);
        const Y = (db: number) => top + 12 + ((0 - Math.max(DB_MIN, Math.min(0, db))) / -DB_MIN) * (bottom - top - 12);
        // mřížka dB
        ctx.lineWidth = 1; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = c.text;
        for (let db = 0; db >= DB_MIN; db -= 20) {
          const y = Math.round(Y(db)) + 0.5;
          ctx.strokeStyle = c.soft; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.fillText(String(db), padL - 4, y);
        }
        // mřížka ms
        const step = niceStep(x1 - x0, 8);
        for (let ms = Math.ceil(x0 / step) * step; ms <= x1; ms += step) {
          const x = Math.round(X(ms)) + 0.5;
          ctx.strokeStyle = Math.abs(ms) < 1e-9 ? c.grid : c.soft;
          ctx.beginPath(); ctx.moveTo(x, top + 12); ctx.lineTo(x, bottom); ctx.stroke();
          if (ri === rows.length - 1) { ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(`${+ms.toFixed(1)}`, x, bottom + 4); }
        }
        if (ri === rows.length - 1) { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText('ms', w - padR, bottom + 4); }
        // šum
        if (scope.noiseDb != null && scope.noiseDb > DB_MIN) {
          const y = Y(scope.noiseDb);
          ctx.setLineDash([3, 4]); ctx.strokeStyle = c.text; ctx.globalAlpha = 0.6;
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
          ctx.setLineDash([]); ctx.globalAlpha = 1;
          ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText('šum', padL + 3, y - 1);
        }
        // poslední jednotlivý úder (slabě)
        const lb = scope.lastBeat;
        if (lb?.env?.length) trace(ctx, lb.env, lb.startMs, lb.stepMs, X, Y, c.main, 0.18, false);

        const series = row.key === 'both' ? (['tic', 'toc'] as const) : [row.key];
        for (const s of series) {
          const env = scope[s];
          if (env?.length) trace(ctx, env, scope.startMs, scope.stepMs, X, Y, s === 'tic' ? c.tic : c.toc, 0.95, true);
        }
        for (const s of series) {
          const marks = s === 'tic' ? scope.ticMarks : scope.tocMarks;
          const lift = scope.liftMs?.[s] ?? null;
          drawMarks(ctx, marks, lift, X, top, bottom, s === 'tic' ? c.tic : c.toc, series.length === 2 && s === 'toc');
        }
        // popisek řádku
        ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        if (row.key === 'both') {
          ctx.fillStyle = c.tic; ctx.fillText('TIK', padL + 4, top);
          ctx.fillStyle = c.toc; ctx.fillText('TAK', padL + 30, top);
        } else {
          ctx.fillStyle = row.key === 'tic' ? c.tic : c.toc; ctx.fillText(row.key === 'tic' ? 'TIK' : 'TAK', padL + 4, top);
        }
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      });
    });
  }, [overlay, staticScope]);

  return <canvas ref={ref} role="img" aria-label={label} className="block w-full h-full" />;
}

function trace(ctx: CanvasRenderingContext2D, env: number[], startMs: number, stepMs: number, X: (ms: number) => number, Y: (db: number) => number, color: string, alpha: number, fill: boolean) {
  ctx.beginPath();
  for (let i = 0; i < env.length; i++) {
    const x = X(startMs + i * stepMs), y = Y(Number.isFinite(env[i]) ? env[i] : DB_MIN);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = 1.25; ctx.stroke();
  if (fill) {
    const yb = Y(DB_MIN);
    ctx.lineTo(X(startMs + (env.length - 1) * stepMs), yb); ctx.lineTo(X(startMs), yb); ctx.closePath();
    ctx.globalAlpha = 0.12; ctx.fillStyle = color; ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const MARKS: { key: 'unlockMs' | 'impulseMs' | 'dropMs'; label: string }[] = [
  { key: 'unlockMs', label: 'odjištění' }, { key: 'impulseMs', label: 'impuls' }, { key: 'dropMs', label: 'dopad' },
];

function drawMarks(ctx: CanvasRenderingContext2D, marks: TgMarks, liftMs: number | null, X: (ms: number) => number, top: number, bottom: number, color: string, second: boolean) {
  if (!marks) return;
  ctx.font = '9.5px ui-sans-serif, system-ui, sans-serif';
  const labelY = top + 13 + (second ? 11 : 0);
  for (const m of MARKS) {
    const ms = marks[m.key];
    if (ms == null || !Number.isFinite(ms)) continue;
    const x = Math.round(X(ms)) + 0.5;
    ctx.strokeStyle = color; ctx.globalAlpha = 0.8; ctx.setLineDash([2, 2]);
    ctx.beginPath(); ctx.moveTo(x, top + 12); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(m.label, x + 3, labelY);
  }
  // závorka zdvihu: od odjištění k dopadu
  const a = marks.unlockMs, b = marks.dropMs;
  if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b)) {
    const xa = X(a), xb = X(b), y = bottom - 10 - (second ? 14 : 0);
    ctx.strokeStyle = color; ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(xa, y - 4); ctx.lineTo(xa, y); ctx.lineTo(xb, y); ctx.lineTo(xb, y - 4); ctx.stroke();
    const text = `zdvih ${(liftMs ?? b - a).toFixed(1)} ms`;
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const tx = (xa + xb) / 2 - tw / 2;
    ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(text, tx, y - 2);
    ctx.lineWidth = 1;
  }
}
