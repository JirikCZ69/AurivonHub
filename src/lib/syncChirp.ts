/**
 * Synchronizační pípnutí Studia (běží v prohlížeči na PC u ponku).
 * Sweep 17,5 → 19,5 kHz, 80 ms, Hannovo okno — téměř neslyšitelné, ale iPhone ho nahraje
 * a pipeline/ingest/sync_chirp.py ho v audiu najde. Parametry MUSÍ odpovídat sync_chirp.py.
 */
const F0 = 17_500;
const F1 = 19_500;
const DURATION = 0.08;
const GAIN = 0.6;
const LEAD_S = 0.03; // naplánovat kousek dopředu → přesně známý okamžik přehrání

let ctx: AudioContext | null = null;
let buffer: AudioBuffer | null = null;

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: 'interactive' });
  }
  return ctx;
}

function chirpBuffer(c: AudioContext): AudioBuffer {
  if (buffer && buffer.sampleRate === c.sampleRate) return buffer;
  const sr = c.sampleRate;
  const n = Math.round(DURATION * sr);
  const b = c.createBuffer(1, n, sr);
  const d = b.getChannelData(0);
  const k = (F1 - F0) / DURATION;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    d[i] = GAIN * hann * Math.sin(2 * Math.PI * (F0 * t + 0.5 * k * t * t));
  }
  buffer = b;
  return b;
}

/** Odemkne zvuk (Safari/Chrome ho pustí až po gestu uživatele). */
export async function unlockSyncAudio(): Promise<boolean> {
  const c = context();
  if (!c) return false;
  if (c.state !== 'running') await c.resume().catch(() => {});
  return c.state === 'running';
}

/**
 * Zahraje pípnutí a vrátí čas PC (epoch ms), kdy skutečně zazní z repráku.
 * getOutputTimestamp zahrnuje výstupní latenci; bez něj odhad přes outputLatency.
 */
export function playSyncChirp(): number {
  const c = context();
  if (!c) return Date.now();
  if (c.state !== 'running') void c.resume();
  const src = c.createBufferSource();
  src.buffer = chirpBuffer(c);
  src.connect(c.destination);
  const at = c.currentTime + LEAD_S;
  src.start(at);

  const ts = typeof c.getOutputTimestamp === 'function' ? c.getOutputTimestamp() : null;
  if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0) {
    return performance.timeOrigin + ts.performanceTime + (at - ts.contextTime) * 1000;
  }
  const latency = (c.outputLatency || c.baseLatency || 0) * 1000;
  return Date.now() + LEAD_S * 1000 + latency;
}
