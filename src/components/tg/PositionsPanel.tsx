'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, ListOrdered, Play, Save, Square, X } from 'lucide-react';
import { canonTgPosition, TG_POSITIONS, type TgPosition } from '@/lib/tgRecord';
import { tgBus } from './bus';
import { fmt, fmtSigned, tgApi, type TgCaptureResult, type TgOrder, type TgState } from './types';
import { ampTone, beTone, rateTone, toneClass } from './Readouts';

export const POSITION_LABEL: Record<TgPosition, string> = {
  DU: 'Ciferník nahoru', DD: 'Ciferník dolů', CL: 'Korunka vlevo', CR: 'Korunka vpravo', CU: 'Korunka nahoře', CD: 'Korunka dole',
};
const POSITION_SHORT: Record<TgPosition, string> = { DU: 'CH', DD: 'CB', CL: '9 h', CR: '3 h', CU: '12 h', CD: '6 h' };
const VERTICAL: TgPosition[] = ['CL', 'CR', 'CU', 'CD'];
export const OUT_STATES = new Set(['Seřizování', 'Hotovo', 'Na prodej', 'Prodano', 'Prodáno', 'Předáno', 'Predano', 'Odevzdáno', 'Odevzdano']);

/** Výchozí fáze měření podle stavu zakázky: po servisu od Seřizování; v „Opravuje se" jen když vstup už je změřený. */
export function defaultStage(o: { stav: string; timegrapher_in: TgOrder['timegrapher_in'] } | null | undefined): 'in' | 'out' {
  if (!o) return 'in';
  if (OUT_STATES.has(o.stav)) return 'out';
  const hasIn = !!o.timegrapher_in && Object.values(o.timegrapher_in).some(v => v && [v.d, v.a, v.b].some(x => x != null && String(x).trim() !== ''));
  return o.stav === 'Opravuje se' && hasIn ? 'out' : 'in';
}

type Fresh = { result: TgCaptureResult; saved: boolean; saving: boolean; error?: string };
/** key = zakázka|fáze při spuštění: výsledek se uloží jen tam, kde měření začalo. */
type Active = { pos: TgPosition; seq: boolean; armed: boolean; key: string };

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(String(v).replace(',', '.').replace(/[−–]/g, '-').trim());
  return String(v).trim() !== '' && Number.isFinite(n) ? n : null;
};

/** Uložené hodnoty fáze ze zakázky (aliasy → kanonické klíče, první vyplněný vyhrává). */
function storedOf(order: TgOrder | null, stage: 'in' | 'out') {
  const raw = order ? (stage === 'out' ? order.timegrapher_out : order.timegrapher_in) : null;
  const out: Partial<Record<TgPosition, { rate: number | null; amplitude: number | null; beatError: number | null }>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const key = canonTgPosition(k) as TgPosition;
    if (!TG_POSITIONS.includes(key)) continue;
    const e = { rate: num(v.d), amplitude: num(v.a), beatError: num(v.b) };
    if (e.rate == null && e.amplitude == null && e.beatError == null) continue;
    if (!out[key]) out[key] = e;
  }
  return out;
}

/** Krátké pípnutí při změně polohy (WebAudio, bez souboru). */
function useBeep() {
  const ctxRef = useRef<AudioContext | null>(null);
  return useCallback((times = 1) => {
    try {
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      const ctx = ctxRef.current ?? (ctxRef.current = new Ctx());
      void ctx.resume();
      for (let i = 0; i < times; i++) {
        const t = ctx.currentTime + i * 0.2;
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.16);
      }
    } catch { /* bez zvuku */ }
  }, []);
}

export function PositionsPanel({ order, stage, state, ensureListening, onSaved }: {
  order: TgOrder | null;
  stage: 'in' | 'out';
  state: TgState | null;
  ensureListening: () => Promise<boolean>;
  onSaved: (orderId: number, data: { timegrapher_in: TgOrder['timegrapher_in']; timegrapher_out: TgOrder['timegrapher_out']; stav?: string }) => void;
}) {
  const [fresh, setFresh] = useState<Partial<Record<TgPosition, Fresh>>>({});
  const [active, setActive] = useState<Active | null>(null);
  const [error, setError] = useState('');
  const [autoSave, setAutoSave] = useState(false);
  const [measureS, setMeasureS] = useState(20);
  const [settleS, setSettleS] = useState(5);
  const [freshKey, setFreshKey] = useState(`${order?.id ?? 0}|${stage}`);
  const activeRef = useRef<Active | null>(null);
  const savingRef = useRef(new Set<TgPosition>());
  const beep = useBeep();

  // Nová zakázka / fáze → čerstvá měření patří k té předchozí, zahodit.
  const key = `${order?.id ?? 0}|${stage}`;
  if (key !== freshKey) { setFreshKey(key); setFresh({}); }

  const ctxRef = useRef({ order, stage, autoSave, measureS, settleS });
  useEffect(() => { ctxRef.current = { order, stage, autoSave, measureS, settleS }; }, [order, stage, autoSave, measureS, settleS]);

  const setAct = useCallback((a: Active | null) => { activeRef.current = a; setActive(a); }, []);

  const save = useCallback(async (pos: TgPosition, result: TgCaptureResult) => {
    const { order: o, stage: st } = ctxRef.current;
    if (!o) return;
    if (savingRef.current.has(pos)) return; // stejná poloha se už ukládá — žádné dvojí uložení
    savingRef.current.add(pos);
    setFresh(f => ({ ...f, [pos]: { result, saved: false, saving: true } }));
    try {
      const res = await fetch('/api/tg/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: o.id, stage: st, position: pos, rate: result.rate, amplitude: result.amplitude, beatError: result.beatError }),
      });
      const data = await res.json().catch(() => null) as { error?: string; timegrapher_in?: TgOrder['timegrapher_in']; timegrapher_out?: TgOrder['timegrapher_out']; stav?: string } | null;
      if (!res.ok) throw new Error(data?.error || `Chyba ${res.status}`);
      setFresh(f => ({ ...f, [pos]: { result, saved: true, saving: false } }));
      onSaved(o.id, { timegrapher_in: data?.timegrapher_in ?? null, timegrapher_out: data?.timegrapher_out ?? null, ...(data?.stav ? { stav: data.stav } : {}) });
    } catch (e) {
      setFresh(f => ({ ...f, [pos]: { result, saved: false, saving: false, error: e instanceof Error ? e.message : 'Uložení selhalo' } }));
    } finally {
      savingRef.current.delete(pos);
    }
  }, [onSaved]);

  const startCapture = useCallback(async (pos: TgPosition, seq: boolean) => {
    setError('');
    if (!(await ensureListening())) { setAct(null); return; }
    const { measureS: m, settleS: s, order: o, stage: st } = ctxRef.current;
    setAct({ pos, seq, armed: false, key: `${o?.id ?? 0}|${st}` });
    beep(1);
    try {
      await tgApi('capture', 'POST', { seconds: m, settleSeconds: s });
    } catch (e) {
      setAct(null);
      setError(e instanceof Error ? e.message : 'Měření nešlo spustit');
    }
  }, [beep, ensureListening, setAct]);

  // Průběh měření sleduje každou událost `state` (mimo render).
  useEffect(() => tgBus.onState(s => {
    const a = activeRef.current;
    if (!a) return;
    const cap = s.capture;
    // Jiná zakázka / fáze během měření → měření (i sekvenci) zrušit, výsledek by patřil jinam.
    const cur = ctxRef.current;
    if (a.key !== `${cur.order?.id ?? 0}|${cur.stage}`) {
      setAct(null);
      void tgApi('capture/cancel', 'POST').catch(() => null);
      return;
    }
    if (!a.armed) {
      // Dokud jádro neukáže NOVÉ měření (ustálení / měření), patří `done` ještě předchozí poloze.
      if (cap && cap.phase !== 'done') setAct({ ...a, armed: true });
      return;
    }
    if (!cap) { setAct(null); return; } // zrušeno / reset / nový start jádra
    if (cap.phase === 'done' && cap.result) {
      const result = cap.result;
      // Hned (synchronně) odzbrojit: další `state` se stejným `done` přijde dřív, než doběhne startCapture.
      const next = a.seq ? TG_POSITIONS[TG_POSITIONS.indexOf(a.pos) + 1] : undefined;
      setAct(next ? { pos: next, seq: true, armed: false, key: a.key } : null);
      setFresh(f => ({ ...f, [a.pos]: { result, saved: false, saving: !!(cur.autoSave && cur.order) } }));
      if (cur.autoSave && cur.order) void save(a.pos, result);
      if (next) { void startCapture(next, true); return; }
      beep(a.seq ? 2 : 1);
    }
  }), [beep, save, setAct, startCapture]);

  const cancel = async () => {
    setAct(null);
    await tgApi('capture/cancel', 'POST').catch(() => null);
  };

  const stored = useMemo(() => storedOf(order, stage), [order, stage]);
  const values = useMemo(() => {
    const out: Partial<Record<TgPosition, { rate: number | null; amplitude: number | null; beatError: number | null }>> = {};
    for (const p of TG_POSITIONS) {
      const f = fresh[p]?.result;
      out[p] = f ? { rate: f.rate, amplitude: f.amplitude, beatError: f.beatError } : stored[p];
    }
    return out;
  }, [fresh, stored]);
  const summary = useMemo(() => positional(values), [values]);

  const cap = state?.capture ?? null;
  const progress = (() => {
    if (!active?.armed || !cap) return null;
    if (cap.phase === 'settle') return { phase: 'settle' as const, left: Math.max(0, cap.settleSeconds - cap.elapsed), frac: cap.settleSeconds ? cap.elapsed / cap.settleSeconds : 1 };
    if (cap.phase === 'measure') {
      // `elapsed` běží od začátku ustálení (t0) i během měření.
      const done = cap.elapsed - cap.settleSeconds;
      return { phase: 'measure' as const, left: Math.max(0, cap.seconds - done), frac: cap.seconds ? Math.min(1, done / cap.seconds) : 1 };
    }
    return null;
  })();

  const busy = active !== null;
  const unsaved = TG_POSITIONS.filter(p => fresh[p] && !fresh[p]!.saved && !fresh[p]!.saving);

  return (
    <div className="flex flex-col gap-3 flex-1">
      {active ? (
        <div className="border border-blue-500/50 bg-blue-600/10 px-3 py-2.5" role="status" aria-live="polite">
          <p className="text-[9.5px] uppercase tracking-[0.2em] text-blue-400 font-semibold">
            {active.seq ? `Poloha ${TG_POSITIONS.indexOf(active.pos) + 1} ze 6` : 'Měření polohy'}
          </p>
          <p className="text-[15px] text-[var(--text-main)] mt-0.5">
            {TG_POSITIONS.indexOf(active.pos) === 0 || !active.seq ? 'Polož hodinky: ' : 'Otoč hodinky: '}<b>{POSITION_LABEL[active.pos]}</b>
          </p>
          <div className="mt-2 flex items-center gap-3">
            <div className="flex-1 h-1.5 bg-[var(--border-soft)] overflow-hidden">
              <div className={`h-full transition-[width] duration-150 ${progress?.phase === 'measure' ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${Math.round((progress?.frac ?? 0) * 100)}%` }} />
            </div>
            <span className="text-[11px] font-mono text-[var(--text-main)] w-28 text-right">
              {!progress ? 'spouštím…' : progress.phase === 'settle' ? `ustálení ${Math.ceil(progress.left)} s` : `měřím ${Math.ceil(progress.left)} s`}
            </span>
            <button type="button" onClick={cancel} className="h-7 px-2 text-[9.5px] uppercase tracking-widest border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-red-400 flex items-center gap-1">
              <X className="w-3 h-3" aria-hidden /> Zrušit
            </button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-1.5">
        {TG_POSITIONS.map(p => {
          const v = values[p];
          const f = fresh[p];
          const isActive = active?.pos === p;
          return (
            <div key={p} className={`border px-2.5 py-2 ${isActive ? 'border-blue-500/60 bg-blue-600/5' : 'border-[var(--border-color)] bg-[var(--bg-main)]'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[10.5px] font-semibold text-[var(--text-main)] truncate">{POSITION_LABEL[p]}</p>
                <span className="text-[9px] font-mono text-[var(--text-faint)]">{p} · {POSITION_SHORT[p]}</span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1 font-mono tabular-nums text-[12px]">
                <span className={v?.rate != null ? toneClass(rateTone(v.rate)) : 'text-[var(--text-faint)]'} title="Chod s/d">{fmtSigned(v?.rate, 1)}</span>
                <span className={v?.amplitude != null ? toneClass(ampTone(v.amplitude)) : 'text-[var(--text-faint)]'} title="Amplituda °">{fmt(v?.amplitude, 0)}°</span>
                <span className={v?.beatError != null ? toneClass(beTone(v.beatError)) : 'text-[var(--text-faint)]'} title="Chyba úderu ms">{fmt(v?.beatError, 1)}</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-1 min-h-[24px]">
                <span className="text-[9.5px] text-[var(--text-faint)] truncate">
                  {f?.saving ? 'ukládám…' : f?.saved ? <span className="text-emerald-500 inline-flex items-center gap-0.5"><Check className="w-3 h-3" aria-hidden />uloženo</span>
                    : f?.error ? <span className="text-red-400" title={f.error}>{f.error}</span>
                      : f ? 'nové, neuloženo' : stored[p] ? 've zakázce' : 'nezměřeno'}
                </span>
                <span className="flex gap-1">
                  {f && !f.saved && order ? (
                    <button type="button" disabled={f.saving} onClick={() => save(p, f.result)} aria-label={`Uložit polohu ${POSITION_LABEL[p]}`}
                      className="h-6 px-1.5 text-[9.5px] uppercase tracking-wider bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1 disabled:opacity-50">
                      <Save className="w-3 h-3" aria-hidden /> Uložit
                    </button>
                  ) : null}
                  <button type="button" disabled={busy} onClick={() => startCapture(p, false)} aria-label={`Změřit polohu ${POSITION_LABEL[p]}`}
                    className="h-6 px-1.5 text-[9.5px] uppercase tracking-wider border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center gap-1 disabled:opacity-40">
                    <Play className="w-3 h-3" aria-hidden /> Změřit
                  </button>
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[10.5px] text-[var(--text-muted)]">
        <label className="flex items-center gap-1.5">Měření
          <input type="number" min={10} max={60} step={5} value={measureS} disabled={busy} aria-label="Délka měření v sekundách"
            onChange={e => setMeasureS(Math.max(10, Math.min(60, Math.round(Number(e.target.value) || 20))))}
            className="w-12 h-6 px-1 bg-[var(--bg-card)] border border-[var(--border-strong)] font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500" /> s
        </label>
        <label className="flex items-center gap-1.5">Ustálení
          <input type="number" min={3} max={15} step={1} value={settleS} disabled={busy} aria-label="Ustálení po otočení v sekundách"
            onChange={e => setSettleS(Math.max(3, Math.min(15, Math.round(Number(e.target.value) || 5))))}
            className="w-12 h-6 px-1 bg-[var(--bg-card)] border border-[var(--border-strong)] font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500" /> s
        </label>
        <label className={`flex items-center gap-1.5 ${order ? '' : 'opacity-50'}`} title={order ? undefined : 'Nejdřív vyber zakázku'}>
          <input type="checkbox" checked={autoSave} disabled={!order} onChange={e => setAutoSave(e.target.checked)} className="accent-blue-600" /> Ukládat hned
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        {busy && active?.seq ? (
          <button type="button" onClick={cancel} className="h-8 px-3 text-[10px] uppercase tracking-widest font-semibold border border-red-500/50 text-red-400 flex items-center gap-2">
            <Square className="w-3.5 h-3.5" aria-hidden /> Zastavit sekvenci
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => startCapture(TG_POSITIONS[0], true)}
            className="h-8 px-3 text-[10px] uppercase tracking-widest font-semibold bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-2 disabled:opacity-50">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <ListOrdered className="w-3.5 h-3.5" aria-hidden />} Změřit všechny polohy
          </button>
        )}
        {unsaved.length > 1 && order ? (
          <button type="button" onClick={() => { for (const p of unsaved) void save(p, fresh[p]!.result); }}
            className="h-8 px-3 text-[10px] uppercase tracking-widest font-semibold border border-blue-500/50 text-blue-400 flex items-center gap-2">
            <Save className="w-3.5 h-3.5" aria-hidden /> Uložit vše ({unsaved.length})
          </button>
        ) : null}
      </div>
      {error ? <p className="text-[11px] text-red-400">{error}</p> : null}

      <div className="mt-auto">
        <Overview order={order} stage={stage} values={values} s={summary} />
      </div>
    </div>
  );
}

type Vals = Partial<Record<TgPosition, { rate: number | null; amplitude: number | null; beatError: number | null } | undefined>>;

/** Rozbor poloh jako AurivonTG (compute_positional_analysis) + pár hodinářských rad. */
export function positional(values: Vals) {
  const rates = TG_POSITIONS.map(p => [p, values[p]?.rate ?? null] as const).filter((x): x is readonly [TgPosition, number] => x[1] != null);
  const amps = TG_POSITIONS.map(p => [p, values[p]?.amplitude ?? null] as const).filter((x): x is readonly [TgPosition, number] => x[1] != null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const delta = rates.length >= 2 ? Math.max(...rates.map(r => r[1])) - Math.min(...rates.map(r => r[1])) : null;
  const du = values.DU?.rate ?? null, dd = values.DD?.rate ?? null;
  const vert = rates.filter(r => VERTICAL.includes(r[0]));
  const vertDelta = vert.length >= 3 ? Math.max(...vert.map(r => r[1])) - Math.min(...vert.map(r => r[1])) : null;
  const slowest = vert.length >= 3 ? vert.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : null;
  const ampH = avg(amps.filter(a => !VERTICAL.includes(a[0])).map(a => a[1]));
  const ampV = avg(amps.filter(a => VERTICAL.includes(a[0])).map(a => a[1]));

  const hints: { tone: 'ok' | 'warn'; text: string }[] = [];
  if (vertDelta != null) {
    if (vertDelta > 10) hints.push({ tone: 'warn', text: `Svislé polohy se liší o ${vertDelta.toFixed(1)} s/d — možná nevyvážená setrvačka (nejpomaleji jde „${POSITION_LABEL[slowest!]}", těžké místo je v té poloze dole).${vertDelta > 15 ? ' Doporučeno vyvážit setrvačku.' : ''}` });
    else hints.push({ tone: 'ok', text: 'Setrvačka vypadá dobře vyvážená.' });
  }
  if (du != null && dd != null && Math.abs(du - dd) > 10) hints.push({ tone: 'warn', text: `Ciferník nahoru a dolů se liší o ${Math.abs(du - dd).toFixed(1)} s/d — zkontroluj čepy setrvačky, vůli a olej v kamenech.` });
  if (ampH != null && ampV != null && ampH - ampV > 50) hints.push({ tone: 'warn', text: `Amplituda ve svislých polohách klesá o ${Math.round(ampH - ampV)}° — zkontroluj čepy a mazání.` });
  return { delta, avgRate: avg(rates.map(r => r[1])), avgAmp: avg(amps.map(a => a[1])), duDd: du != null && dd != null ? du - dd : null, vertDelta, count: rates.length, hints };
}

const OTHER_STAGE = { in: 'out', out: 'in' } as const;

/** Rozbor poloh + porovnání před / po servisu (vždy vidět, prázdné hodnoty = „—"). */
function Overview({ order, stage, values, s }: { order: TgOrder | null; stage: 'in' | 'out'; values: Vals; s: ReturnType<typeof positional> }) {
  const other = storedOf(order, OTHER_STAGE[stage]);
  const col = (st: 'in' | 'out') => (st === stage ? values : other);
  const cell = (v: { rate: number | null; amplitude: number | null } | undefined, live: boolean) => (
    <td className={`py-[2px] px-2 text-right whitespace-nowrap ${live ? '' : 'opacity-80'}`}>
      <span className={v?.rate != null ? toneClass(rateTone(v.rate)) : 'text-[var(--text-faint)]'}>{fmtSigned(v?.rate, 1)}</span>
      <span className="text-[var(--text-faint)]"> · </span>
      <span className={v?.amplitude != null ? toneClass(ampTone(v.amplitude)) : 'text-[var(--text-faint)]'}>{fmt(v?.amplitude, 0)}°</span>
    </td>
  );
  return (
    <div className="border-t border-[var(--border-color)] pt-3 space-y-3">
      <dl className="grid grid-cols-4 gap-1.5 text-center">
        {[
          ['Max. rozdíl', s.delta != null ? s.delta.toFixed(1) : '—', 's/d'],
          ['Průměr chodu', fmtSigned(s.avgRate, 1), 's/d'],
          ['Průměr ampl.', fmt(s.avgAmp, 0), '°'],
          ['CH − CB', fmtSigned(s.duDd, 1), 's/d'],
        ].map(([k, v, u]) => (
          <div key={k} className="border border-[var(--border-color)] bg-[var(--bg-main)] py-1.5">
            <dt className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)]">{k}</dt>
            <dd className="font-mono tabular-nums text-[13px] text-[var(--text-main)] mt-0.5">{v}<span className="text-[9px] text-[var(--text-faint)] ml-0.5">{u}</span></dd>
          </div>
        ))}
      </dl>
      <table className="w-full text-[10.5px] font-mono tabular-nums">
        <thead>
          <tr className="text-[8.5px] font-sans uppercase tracking-widest text-[var(--text-faint)]">
            <th className="text-left font-semibold pb-1 text-[var(--text-main)]">Rozbor poloh</th>
            {(['in', 'out'] as const).map(st => (
              <th key={st} className={`text-right font-normal pb-1 px-2 ${st === stage ? 'text-blue-400' : ''}`}>{st === 'in' ? 'Před servisem' : 'Po servisu'}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border-color)] border-t border-[var(--border-color)]">
          {TG_POSITIONS.map(p => (
            <tr key={p}>
              <td className="py-[2px] font-sans text-[10.5px] text-[var(--text-muted)] whitespace-nowrap">{POSITION_LABEL[p]}</td>
              {cell(col('in')[p], stage === 'in')}
              {cell(col('out')[p], stage === 'out')}
            </tr>
          ))}
        </tbody>
      </table>
      {s.hints.length ? s.hints.map((h, i) => (
        <p key={i} className={`text-[11px] leading-snug ${h.tone === 'warn' ? 'text-amber-500 dark:text-amber-400' : 'text-emerald-500 dark:text-emerald-400'}`}>{h.text}</p>
      )) : (
        <p className="text-[10.5px] text-[var(--text-faint)] leading-snug">Po změření aspoň 3 svislých poloh se tu ukáže vyvážení setrvačky a rady.</p>
      )}
    </div>
  );
}