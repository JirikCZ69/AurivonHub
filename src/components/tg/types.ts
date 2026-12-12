/** Typy podle kontraktu měřicího jádra (tg-engine/API.md). Chybějící hodnota = null. */

export type TgBph = 'auto' | number;
export const BPH_OPTIONS = [12000, 14400, 17280, 18000, 19800, 21600, 25200, 28800, 36000, 43200] as const;
export const AVG_OPTIONS = [2, 4, 8, 16, 30, 60] as const;
export type TgFilter = 'standard' | 'narrow' | 'wide';

export type TgSettings = {
  deviceId: number | null;
  bph: TgBph;
  liftAngle: number;
  avgSeconds: number;
  ampCalOffset: number;
  filter: TgFilter;
  gainDb: number;
  /** s/d: korekce krystalu zvukové karty, jádro ji přičítá k naměřenému chodu (−100…+100) */
  rateCal: number;
};

export type TgDevice = { id: number; name: string; hostApi?: string; defaultSampleRate?: number };

export type TgStatus = {
  version?: string;
  listening: boolean;
  device: { id: number; name: string; hostApi?: string } | null;
  sampleRate: number | null;
  devices: TgDevice[];
  settings: TgSettings;
  recording: { file: string; seconds: number | null; maxSeconds: number } | null;
  /** poslední chyba výpočtu jádra (česky), jinak null */
  error?: string | null;
};

export type TgCaptureResult = { rate: number | null; beatError: number | null; amplitude: number | null; beats: number | null; quality: number | null };
export type TgCapture = {
  phase: 'settle' | 'measure' | 'done';
  elapsed: number;
  seconds: number;
  settleSeconds: number;
  result: TgCaptureResult | null;
};

export type TgSignalStatus = 'idle' | 'no_signal' | 'searching' | 'locked' | 'clipping' | 'error';

export type TgState = {
  t: number;
  listening: boolean;
  status: TgSignalStatus;
  message: string;
  levelDb: number | null;
  snrDb: number | null;
  bph: number | null;
  bphAuto: boolean;
  liftAngle: number | null;
  rate: number | null;
  beatError: number | null;
  amplitude: number | null;
  amplitudeTic: number | null;
  amplitudeToc: number | null;
  quality: number | null;
  beats: number | null;
  windowSeconds: number | null;
  residualUs: number | null;
  capture: TgCapture | null;
};

export type TgBeat = { k: number; t: number; tic: boolean; ok: boolean };

export type TgMarks = { unlockMs: number | null; impulseMs: number | null; dropMs: number | null; events?: number[] } | null;
export type TgScope = {
  startMs: number;
  stepMs: number;
  tic: number[] | null;
  toc: number[] | null;
  ticMarks: TgMarks;
  tocMarks: TgMarks;
  liftMs: { tic: number | null; toc: number | null } | null;
  noiseDb: number | null;
  lastBeat: { tic?: boolean; startMs: number; stepMs: number; env: number[] } | null;
  /** jak jádro našlo zvuky úderu (např. "env") */
  mode?: string;
};

export type TgHistoryPoint = { t: number; rate: number | null; amplitude: number | null; beatError: number | null };

export type TgRecording = {
  file: string;
  orderId: number | null;
  createdAt: string | number | null;
  seconds: number | null;
  sampleRate: number | null;
  bph: number | null;
  result: TgRecordingResult | null;
};

/** Výsledek vyhodnocení nahrávky (recordings.py → engine.result_dict, u analyze navíc bph). */
export type TgRecordingResult = {
  rate: number | null; beatError: number | null; amplitude: number | null;
  amplitudeTic?: number | null; amplitudeToc?: number | null;
  beats?: number | null; quality?: number | null; residualUs?: number | null; windowSeconds?: number | null;
  note?: string | null; bph?: number | null;
};

export type TgOrder = {
  id: number;
  znacka: string;
  model: string;
  kalibr: string;
  stav: string;
  zakaznik_jmeno: string;
  timegrapher_in: Record<string, { d?: unknown; a?: unknown; b?: unknown } | null> | null;
  timegrapher_out: Record<string, { d?: unknown; a?: unknown; b?: unknown } | null> | null;
};

export type ApiError = { error: string; hint?: string };

/** Volání jádra přes proxy Hubu. Vyhazuje TgApiError s českou zprávou. */
export class TgApiError extends Error {
  constructor(message: string, public status: number, public hint?: string) { super(message); }
}

export async function tgApi<T>(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/tg/engine/${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new TgApiError('Hub není dostupný', 0);
  }
  const data = (await res.json().catch(() => null)) as (T & Partial<ApiError>) | null;
  if (!res.ok) throw new TgApiError(data?.error || `Chyba ${res.status}`, res.status, data?.hint);
  return data as T;
}

export const fmtSigned = (n: number | null | undefined, digits = 1) => (n == null || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(digits)}`);
export const fmt = (n: number | null | undefined, digits = 0) => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(digits));
