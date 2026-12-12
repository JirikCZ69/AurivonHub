'use client';
import { useEffect, useRef } from 'react';
import { drawLoop, fitCanvas, tgBus } from './bus';

export type TapeScale = 1 | 2 | 5 | 10 | 'auto';
const SCALES = [1, 2, 5, 10] as const;

/**
 * Papírová stopa jako na Watch-O-Scope: x = čas (posun doleva), y = odchylka úderu od nominálu v ms.
 * Nahoru = hodinky předbíhají. Hodnota se zalamuje do zobrazeného rozsahu (jako papír), takže rychlé hodinky
 * kreslí šikmé pruhy. Tic a toc mají vlastní barvu; slabá čára = přímka podle aktuálního chodu.
 */
export function PaperTape({ seconds, scale, label, onAutoScale }: { seconds: number; scale: TapeScale; label: string; onAutoScale?: (s: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const autoRef = useRef<number>(2);
  const reportRef = useRef(onAutoScale);
  useEffect(() => { reportRef.current = onAutoScale; }, [onAutoScale]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return drawLoop(canvas, () => `${tgBus.beatsVer}|${seconds}|${scale}|${tgBus.bph}|${tgBus.rate}|${tgBus.rateCal}`, c => {
      const fit = fitCanvas(canvas);
      if (!fit) return;
      const { ctx, w, h } = fit;
      const padL = 44, padR = 10, padT = 8, padB = 20;
      const pw = w - padL - padR, ph = h - padT - padB;
      const ring = tgBus.beats;
      const bph = tgBus.bph;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';

      if (!bph || !ring.length || ring.t0 === null || ring.k0 === null) {
        ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(ring.length ? 'Čekám na BPH…' : 'Zatím žádné údery', w / 2, h / 2);
        return;
      }
      const T = 3600 / bph;
      const t0 = ring.t0, k0 = ring.k0;
      const tEnd = Math.max(ring.lastT() ?? 0, tgBus.t);
      const tStart = tEnd - seconds;
      // Chod r [s/d] ⇒ úder se posouvá o −r/86,4 ms za sekundu; kreslíme −y, takže přímka stoupá o +r/86,4.
      const slope = tgBus.rate != null ? tgBus.rate / 86.4 : null; // ms za sekundu
      // Jádro přičítá korekci krystalu zvukovky jen k chodu, časy úderů jsou surové → stejnou korekci dáme i bodům,
      // jinak by se body rozjely s přímkou o rateCal/86,4 ms/s.
      const cal = (Number.isFinite(tgBus.rateCal) ? tgBus.rateCal : 0) / 86.4;

      // viditelné údery: v = −(t − t0 − (k − k0)·T)·1000 + cal·(t − t0)  (nahoru = předbíhá)
      const vs: number[] = [], ts: number[] = [], fl: number[] = [];
      for (let n = ring.length - 1; n >= 0; n--) {
        const i = ring.at(n);
        const t = ring.t[i];
        if (t < tStart) break;
        ts.push(t); vs.push(-((t - t0) - (ring.k[i] - k0) * T) * 1000 + cal * (t - t0)); fl.push(ring.flags[i]);
      }

      // přímka podle chodu: posun zvolený jako průměr zbytků platných úderů
      let icpt: number | null = null;
      if (slope != null) {
        let sum = 0, cnt = 0;
        for (let j = 0; j < vs.length; j++) if (fl[j] & 2) { sum += vs[j] - slope * (ts[j] - t0); cnt++; }
        if (cnt) icpt = sum / cnt;
      }

      // automatický rozsah: rozptyl zbytků kolem přímky (s rezervou), s hysterezí
      let S: number;
      if (scale === 'auto') {
        let lo = Infinity, hi = -Infinity;
        for (let j = 0; j < vs.length; j++) {
          if (!(fl[j] & 2)) continue;
          const r = vs[j] - (slope != null && icpt != null ? icpt + slope * (ts[j] - t0) : 0);
          if (r < lo) lo = r; if (r > hi) hi = r;
        }
        const need = Number.isFinite(lo) ? (hi - lo) * 0.65 + 0.15 : 1;
        const cur = autoRef.current;
        let pick: number = SCALES.find(s => s >= need) ?? 10;
        if (pick < cur && need > cur * 0.45) pick = cur; // nezmenšuj hned
        if (pick !== cur) { autoRef.current = pick; reportRef.current?.(pick); }
        S = autoRef.current;
      } else S = scale;

      const span = 2 * S;
      const wrap = (v: number) => ((((v + S) % span) + span) % span) - S;
      const X = (t: number) => padL + ((t - tStart) / seconds) * pw;
      const Y = (v: number) => padT + ph / 2 - (v / S) * (ph / 2);

      // mřížka
      ctx.strokeStyle = c.soft; ctx.lineWidth = 1; ctx.fillStyle = c.text;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const yStep = S <= 1 ? 0.25 : S <= 2 ? 0.5 : S <= 5 ? 1 : 2;
      for (let v = -S; v <= S + 1e-9; v += yStep) {
        const y = Math.round(Y(v)) + 0.5;
        ctx.strokeStyle = Math.abs(v) < 1e-9 ? c.grid : c.soft;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        if (Math.abs((v / yStep) % 2) < 1e-6 || S <= 1) ctx.fillText(`${v > 0 ? '+' : ''}${+v.toFixed(2)}`, padL - 5, y);
      }
      const xStep = seconds <= 10 ? 1 : seconds <= 30 ? 5 : 10;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (let s = 0; s <= seconds; s += xStep) {
        const x = Math.round(X(tEnd - s)) + 0.5;
        ctx.strokeStyle = c.soft;
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
        ctx.fillText(s === 0 ? 'teď' : `−${s} s`, x, padT + ph + 5);
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('ms', 4, padT);

      ctx.save();
      ctx.beginPath(); ctx.rect(padL, padT, pw, ph); ctx.clip();

      // přímka chodu (zalomená)
      if (slope != null && icpt != null) {
        ctx.strokeStyle = c.line; ctx.globalAlpha = 0.45; ctx.lineWidth = 1.25;
        ctx.beginPath();
        let prev: number | null = null;
        const steps = 240;
        for (let s = 0; s <= steps; s++) {
          const t = tStart + (seconds * s) / steps;
          const v = wrap(icpt + slope * (t - t0));
          if (prev === null || Math.abs(v - prev) > S) ctx.moveTo(X(t), Y(v)); else ctx.lineTo(X(t), Y(v));
          prev = v;
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // body
      const r = vs.length > 600 ? 1.1 : 1.6;
      for (const pass of [0, 1, 2]) {
        ctx.fillStyle = pass === 0 ? c.text : pass === 1 ? c.tic : c.toc;
        ctx.globalAlpha = pass === 0 ? 0.35 : 0.95;
        ctx.beginPath();
        for (let j = 0; j < vs.length; j++) {
          const ok = (fl[j] & 2) !== 0, tic = (fl[j] & 1) !== 0;
          if (pass === 0 ? ok : !ok || (pass === 1) !== tic) continue;
          const x = X(ts[j]), y = Y(wrap(vs[j]));
          ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      ctx.strokeStyle = c.grid; ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
    });
  }, [seconds, scale]);

  return <canvas ref={ref} role="img" aria-label={label} className="block w-full h-full" />;
}
