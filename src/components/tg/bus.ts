/**
 * Rychlá data měření mimo React (údery, osciloskop, historie). Plátna si je čtou v requestAnimationFrame
 * a překreslí se jen při změně verze — žádný re-render stránky na každý úder.
 */
import type { TgHistoryPoint, TgScope, TgState } from './types';

export const BEAT_CAPACITY = 2000;
export const HISTORY_CAPACITY = 900; // 15 min po 1 s

export class BeatRing {
  readonly t = new Float64Array(BEAT_CAPACITY);
  readonly k = new Float64Array(BEAT_CAPACITY);
  /** bit 0 = tic, bit 1 = ok */
  readonly flags = new Uint8Array(BEAT_CAPACITY);
  start = 0;
  length = 0;
  /** referenční úder (první po zámku) pro papírovou stopu */
  t0: number | null = null;
  k0: number | null = null;

  push(k: number, t: number, tic: boolean, ok: boolean) {
    // Pořadí úderů jde jen dopředu; když k nebo t couvne (reset / nový start jádra bez `relock`), začni stopu znovu.
    if (this.length) {
      const last = this.at(this.length - 1);
      if (k <= this.k[last] || t < this.t[last]) this.clear();
    }
    if (this.t0 === null || this.k0 === null) { this.t0 = t; this.k0 = k; }
    const i = (this.start + this.length) % BEAT_CAPACITY;
    this.t[i] = t; this.k[i] = k; this.flags[i] = (tic ? 1 : 0) | (ok ? 2 : 0);
    if (this.length < BEAT_CAPACITY) this.length++;
    else this.start = (this.start + 1) % BEAT_CAPACITY;
  }
  clear() { this.start = 0; this.length = 0; this.t0 = null; this.k0 = null; }
  /** index n-tého úderu od nejstaršího */
  at(n: number) { return (this.start + n) % BEAT_CAPACITY; }
  lastT() { return this.length ? this.t[this.at(this.length - 1)] : null; }
}

export class TgBus {
  beats = new BeatRing();
  beatsVer = 0;
  scope: TgScope | null = null;
  scopeVer = 0;
  history: TgHistoryPoint[] = [];
  historyVer = 0;
  /** poslední hodnoty ze `state` (pro plátna) */
  bph: number | null = null;
  rate: number | null = null;
  beatError: number | null = null;
  /** korekce krystalu zvukovky (s/d) z nastavení — jádro ji přičítá k chodu, ne k časům úderů */
  rateCal = 0;
  t = 0;
  /** posluchači každé události `state` (≈ 8× za s) — pro logiku měření poloh, ne pro kreslení */
  readonly stateListeners = new Set<(s: TgState) => void>();
  onState(fn: (s: TgState) => void) { this.stateListeners.add(fn); return () => { this.stateListeners.delete(fn); }; }

  reset() {
    this.beats.clear(); this.beatsVer++;
    this.scope = null; this.scopeVer++;
    this.history = []; this.historyVer++;
    this.t = 0;
  }
  clearHistory() { this.history = []; this.historyVer++; }
  addHistory(p: TgHistoryPoint) {
    const last = this.history[this.history.length - 1];
    if (last && p.t <= last.t) {
      if (p.t < last.t - 1) this.history = []; // čas jádra začal znovu (nový start / reset)
      else return;                             // duplicita (např. přehraná historie po novém připojení)
    }
    this.history.push(p);
    if (this.history.length > HISTORY_CAPACITY) this.history.splice(0, this.history.length - HISTORY_CAPACITY);
    this.historyVer++;
  }
}

export const tgBus = new TgBus();

/** Barvy z CSS proměnných (světlý / tmavý motiv). */
export function themeColors(el: Element) {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    text: v('--text-faint', '#8492a8'),
    main: v('--text-main', '#ffffff'),
    grid: v('--border-color', '#22334e'),
    soft: v('--border-soft', 'rgba(34,51,78,0.4)'),
    tic: '#38bdf8',
    toc: '#f59e0b',
    line: '#10b981',
    bad: '#ef4444',
  };
}
export type ThemeColors = ReturnType<typeof themeColors>;

/**
 * Plátno ostré na každém displeji: velikost podle CSS × devicePixelRatio.
 * Vrací kontext s měřítkem v CSS pixelech, nebo null když je plátno skryté.
 */
export function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/**
 * Smyčka kreslení: zavolá draw() v requestAnimationFrame jen když `version()` vrátí jinou hodnotu
 * nebo se změní velikost plátna / motiv. Vrací funkci na zastavení.
 */
export function drawLoop(canvas: HTMLCanvasElement, version: () => string | number, draw: (colors: ThemeColors) => void): () => void {
  let raf = 0, last: string | number | null = null, size = '', colors = themeColors(canvas), colorsAt = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now - colorsAt > 2000) {
      const c = themeColors(canvas);
      if (JSON.stringify(c) !== JSON.stringify(colors)) { colors = c; last = null; }
      colorsAt = now;
    }
    const s = `${canvas.clientWidth}x${canvas.clientHeight}x${window.devicePixelRatio}`;
    const v = version();
    if (v === last && s === size) return;
    last = v; size = s;
    draw(colors);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/** „Hezký" krok mřížky pro rozsah. */
export function niceStep(range: number, target = 5) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}
