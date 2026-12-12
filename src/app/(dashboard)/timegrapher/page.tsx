'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, AudioLines, Info, Layers, ListChecks, Mic, MicOff, RotateCcw, Settings2, Unplug } from 'lucide-react';
import { useTgEngine } from '@/components/tg/useTgEngine';
import { tgBus } from '@/components/tg/bus';
import { Readouts } from '@/components/tg/Readouts';
import { PaperTape, type TapeScale } from '@/components/tg/PaperTape';
import { ScopeView } from '@/components/tg/ScopeView';
import { HistoryChart } from '@/components/tg/HistoryChart';
import { defaultStage, PositionsPanel } from '@/components/tg/PositionsPanel';
import { RecordingsPanel } from '@/components/tg/RecordingsPanel';
import { SettingsDrawer } from '@/components/tg/SettingsDrawer';
import { fmt, fmtSigned, tgApi, type TgOrder, type TgSettings, type TgState, type TgStatus } from '@/components/tg/types';

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)]';
const head = 'flex-shrink-0 px-3.5 py-2 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between gap-3';
const h2 = 'text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2';
const seg = (on: boolean) => `h-6 px-2 text-[10px] font-mono border -ml-px first:ml-0 ${on ? 'border-blue-500/60 bg-blue-600/15 text-blue-400 relative z-10' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`;
const LISTEN_PREF = 'tg.listenOnOpen';

const PILL: Record<TgState['status'], { text: string; cls: string }> = {
  idle: { text: 'Připraveno', cls: 'border-[var(--border-strong)] text-[var(--text-muted)]' },
  no_signal: { text: 'Bez signálu', cls: 'border-amber-500/50 text-amber-500' },
  searching: { text: 'Hledám údery', cls: 'border-amber-500/50 text-amber-500' },
  locked: { text: 'Měřím', cls: 'border-emerald-500/50 text-emerald-500' },
  clipping: { text: 'Přebuzeno', cls: 'border-red-500/50 text-red-400' },
  error: { text: 'Chyba', cls: 'border-red-500/50 text-red-400' },
};

export default function TimegrapherPage() {
  const { conn, offline, state, status, setStatus, refreshStatus } = useTgEngine();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [orders, setOrders] = useState<TgOrder[] | null>(null);
  const [ordersError, setOrdersError] = useState('');
  const [orderId, setOrderId] = useState<number | null>(null);
  const [stage, setStage] = useState<'in' | 'out'>('in');
  const [tapeSeconds, setTapeSeconds] = useState(30);
  const [tapeScale, setTapeScale] = useState<TapeScale>('auto');
  const [autoScale, setAutoScale] = useState(2);
  const [overlay, setOverlay] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tab, setTab] = useState<'pos' | 'rec'>('pos');

  const online = !offline && conn === 'open';
  const listening = state?.listening ?? status?.listening ?? false;
  const order = orders?.find(o => o.id === orderId) ?? null;

  useEffect(() => {
    let alive = true;
    fetch('/api/tg/orders', { cache: 'no-store' })
      .then(async r => { const d = await r.json().catch(() => null); if (!r.ok) throw new Error((d as { error?: string } | null)?.error || 'Zakázky nejdou načíst'); return d as TgOrder[]; })
      .then(d => { if (alive) setOrders(d); })
      .catch(e => { if (alive) { setOrders([]); setOrdersError(e instanceof Error ? e.message : 'Zakázky nejdou načíst'); } });
    return () => { alive = false; };
  }, []);

  const call = useCallback(async (path: string, body?: unknown) => {
    setBusy(true); setActionError('');
    try {
      const s = await tgApi<TgStatus>(path, 'POST', body);
      if (s && typeof s === 'object' && 'settings' in s) setStatus(s);
      return s;
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Akce selhala');
      return null;
    } finally { setBusy(false); }
  }, [setStatus]);

  const applySettings = useCallback((patch: Partial<TgSettings>) => { void call('settings', patch); }, [call]);

  const ensureListening = useCallback(async () => {
    if (listening) return true;
    const s = await call('start');
    if (s) localStorage.setItem(LISTEN_PREF, '1');
    return !!s;
  }, [call, listening]);

  const toggleListening = useCallback(async () => {
    if (listening) { if (await call('stop')) localStorage.setItem(LISTEN_PREF, '0'); }
    else if (await call('start')) localStorage.setItem(LISTEN_PREF, '1');
  }, [call, listening]);

  const reset = useCallback(async () => {
    if (await call('reset')) tgBus.reset();
  }, [call]);

  // Poslouchat hned po otevření, když to tak hodinář minule nechal.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!status || autoStarted.current) return;
    autoStarted.current = true;
    if (!status.listening && localStorage.getItem(LISTEN_PREF) === '1') {
      tgApi<TgStatus>('start', 'POST').then(s => setStatus(s)).catch(() => null);
    }
  }, [status, setStatus]);

  // Klávesy: mezerník = poslech, R = znovu (ne když se píše do pole).
  const keys = useRef({ toggleListening, reset, online });
  useEffect(() => { keys.current = { toggleListening, reset, online }; }, [toggleListening, reset, online]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'AUDIO'].includes(t.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (!keys.current.online) return;
      if (e.code === 'Space') { e.preventDefault(); void keys.current.toggleListening(); }
      else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); void keys.current.reset(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectOrder = (id: number | null) => {
    setOrderId(id);
    const o = orders?.find(x => x.id === id);
    setStage(defaultStage(o));
  };
  const onSaved = useCallback((id: number, data: Partial<TgOrder>) => {
    setOrders(os => os?.map(o => (o.id === id ? { ...o, ...data } : o)) ?? os);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const level = state?.levelDb ?? null;
  const clipping = state?.status === 'clipping' || (level != null && level > -1);
  const pill = !online ? { text: 'Jádro neběží', cls: 'border-red-500/50 text-red-400' }
    : !listening ? { text: 'Neposlouchá', cls: 'border-[var(--border-strong)] text-[var(--text-faint)]' }
      : state ? PILL[state.status] ?? PILL.idle : { text: 'Připojuji…', cls: 'border-[var(--border-strong)] text-[var(--text-faint)]' };

  const banner = !online || !listening || !state ? null
    : state.status === 'no_signal' ? { tone: 'warn', text: 'Přilož hodinky ke stojánku', sub: state.message }
      : state.status === 'clipping' ? { tone: 'bad', text: 'Příliš hlasité — sniž zesílení', sub: 'V nastavení vstupu nebo ve Windows ubér zesílení mikrofonu.' }
        : state.status === 'error' ? { tone: 'bad', text: state.message || 'Chyba měření', sub: '' }
          : null;

  const values = state ? `chod ${fmtSigned(state.rate, 1)} s/d, amplituda ${fmt(state.amplitude, 0)}°, chyba úderu ${fmt(state.beatError, 1)} ms` : 'bez dat';
  const recCount = status?.recording ? '●' : null;

  return (
    <div className="p-4 sm:p-6 short:p-3.5 fit:p-4 max-w-[1800px] mx-auto flex flex-col gap-4 fit:gap-3 pb-16 fit:pb-4 fit:h-full fit:overflow-hidden">
      {/* HLAVIČKA */}
      <div className="flex-shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 fit:pb-2.5">
        <div className="min-w-0 flex items-center gap-3">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <Activity className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" aria-hidden /> Timegrapher
          </h1>
          <span className={`text-[9.5px] uppercase tracking-widest px-2 py-1 border ${pill.cls}`} role="status" aria-live="polite">{pill.text}</span>
          {state?.message && online && listening ? <span className="hidden xl:inline text-[10.5px] text-[var(--text-faint)] truncate max-w-xs">{state.message}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LevelMeter db={online && listening ? level : null} clipping={clipping} />
          <button type="button" onClick={toggleListening} disabled={!online || busy} aria-pressed={listening}
            aria-label={listening ? 'Zastavit poslech (mezerník)' : 'Spustit poslech (mezerník)'}
            className={`h-8 px-3 text-[10px] uppercase tracking-widest font-semibold flex items-center gap-2 disabled:opacity-50 ${listening ? 'border border-red-500/50 text-red-400 hover:bg-red-500/10' : 'bg-blue-600 hover:bg-blue-500 text-white'}`}>
            {listening ? <MicOff className="w-3.5 h-3.5" aria-hidden /> : <Mic className="w-3.5 h-3.5" aria-hidden />} {listening ? 'Stop' : 'Start'}
          </button>
          <button type="button" onClick={reset} disabled={!online || busy || !listening} aria-label="Začít měřit znovu (R)" title="Smazat naměřená data a měřit od teď (R)"
            className="h-8 px-3 text-[10px] uppercase tracking-widest border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center gap-2 disabled:opacity-50">
            <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Reset
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)} aria-label="Nastavení vstupu"
            className="h-8 w-8 flex items-center justify-center border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)]">
            <Settings2 className="w-4 h-4" aria-hidden />
          </button>
        </div>
      </div>

      {!online && conn !== 'connecting' ? (
        <div className={`${card} flex-shrink-0 p-4 flex items-start gap-3`} role="alert">
          <Unplug className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" aria-hidden />
          <div>
            <p className="text-[13px] font-semibold text-[var(--text-main)]">{offline?.error || 'Měřicí jádro neběží'}</p>
            <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5">{offline?.hint || 'Spusť na tomto PC měřicí jádro (tg-engine). Stránka se připojí sama, jakmile naběhne.'}</p>
          </div>
        </div>
      ) : null}
      {banner ? (
        <div className={`flex-shrink-0 border px-4 py-2 flex items-center gap-3 ${banner.tone === 'bad' ? 'border-red-500/50 bg-red-500/5' : 'border-amber-500/50 bg-amber-500/5'}`} role="status">
          <AlertTriangle className={`w-4 h-4 flex-shrink-0 ${banner.tone === 'bad' ? 'text-red-400' : 'text-amber-500'}`} aria-hidden />
          <p className="text-[12.5px] text-[var(--text-main)] font-semibold">{banner.text}</p>
          {banner.sub && banner.sub !== banner.text ? <p className="text-[11px] text-[var(--text-muted)]">{banner.sub}</p> : null}
        </div>
      ) : null}
      {actionError ? <p className="flex-shrink-0 text-[11.5px] text-red-400" role="alert">{actionError}</p> : null}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 fit:gap-3 fit:flex-1 fit:min-h-0">
        {/* MĚŘENÍ */}
        <div className="xl:col-span-8 flex flex-col gap-4 fit:gap-3 min-w-0 fit:min-h-0">
          <Readouts state={online ? state : null} status={status} busy={busy || !online} onSettings={applySettings} />

          <section className={`${card} flex flex-col fit:flex-1 fit:min-h-0`}>
            <div className={head}>
              <h2 className={h2}>Stopa <span className="font-normal normal-case tracking-normal text-[var(--text-faint)] text-[10px]">nahoru = předbíhá · <span className="text-sky-400">tik</span> / <span className="text-amber-500">tak</span></span></h2>
              <div className="flex items-center gap-3">
                <div className="flex" role="group" aria-label="Délka stopy">
                  {[10, 30, 60].map(s => <button key={s} type="button" aria-pressed={tapeSeconds === s} onClick={() => setTapeSeconds(s)} className={seg(tapeSeconds === s)}>{s} s</button>)}
                </div>
                <div className="flex" role="group" aria-label="Svislý rozsah stopy">
                  {(['auto', 1, 2, 5, 10] as const).map(s => (
                    <button key={s} type="button" aria-pressed={tapeScale === s} onClick={() => setTapeScale(s)} className={seg(tapeScale === s)}>
                      {s === 'auto' ? `auto ±${autoScale}` : `±${s}`}
                    </button>
                  ))}
                  <span className="h-6 px-1.5 text-[10px] text-[var(--text-faint)] flex items-center">ms</span>
                </div>
              </div>
            </div>
            <Plot className="h-[340px] fit:h-auto fit:flex-1 fit:min-h-[180px]">
              <PaperTape seconds={tapeSeconds} scale={tapeScale} onAutoScale={setAutoScale} label={`Papírová stopa úderů za posledních ${tapeSeconds} s; ${values}`} />
            </Plot>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 fit:gap-3 flex-shrink-0">
            <section className={card}>
              <div className={head}>
                <h2 className={h2}>
                  Osciloskop
                  <span title="Čárkované značky: odjištění, impuls, dopad. Z délky zdvihu (závorka) se počítá amplituda — když značky nesedí na zvuky, amplituda neplatí."
                    className="cursor-help text-[var(--text-faint)] hover:text-[var(--text-main)]" aria-label="Nápověda k osciloskopu">
                    <Info className="w-3 h-3" aria-hidden />
                  </span>
                </h2>
                <button type="button" aria-pressed={overlay} onClick={() => setOverlay(o => !o)}
                  className={`h-6 px-2 text-[9.5px] uppercase tracking-wider border flex items-center gap-1.5 ${overlay ? 'border-blue-500/60 text-blue-400' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}>
                  <Layers className="w-3 h-3" aria-hidden /> Přes sebe
                </button>
              </div>
              <Plot className="h-[280px] fit:h-[clamp(170px,25vh,260px)]">
                <ScopeView overlay={overlay} label={`Osciloskop průměrného tiku a taku; amplituda ${fmt(state?.amplitude, 0)}°, zdvihový úhel ${fmt(status?.settings.liftAngle ?? state?.liftAngle, 1)}°`} />
              </Plot>
            </section>
            <section className={card}>
              <div className={head}><h2 className={h2}>Vývoj <span className="font-normal normal-case tracking-normal text-[var(--text-faint)] text-[10px]">posledních 10 min</span></h2></div>
              <Plot className="h-[280px] fit:h-[clamp(170px,25vh,260px)]">
                <HistoryChart label={`Vývoj chodu a amplitudy za posledních 10 minut; teď ${values}`} />
              </Plot>
            </section>
          </div>
        </div>

        {/* ZAKÁZKA · POLOHY · NAHRÁVKY */}
        <section className={`xl:col-span-4 min-w-0 ${card} flex flex-col fit:min-h-0`}>
          <div className="flex-shrink-0 p-3 space-y-2 border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
            <p className={h2}>Zakázka</p>
            <select aria-label="Zakázka" value={orderId ?? ''} onChange={e => selectOrder(e.target.value ? Number(e.target.value) : null)}
              className="w-full h-8 px-2 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11.5px] text-[var(--text-main)] focus:outline-none focus:border-blue-500">
              <option value="">{orders === null ? 'Načítám zakázky…' : 'Bez zakázky (jen měřit)'}</option>
              {(orders ?? []).map(o => <option key={o.id} value={o.id}>#{o.id} {o.znacka} {o.model} · {o.zakaznik_jmeno} ({o.stav})</option>)}
            </select>
            {ordersError ? <p className="text-[10.5px] text-red-400">{ordersError}</p> : null}
            <div className="flex" role="group" aria-label="Fáze měření">
              {([['in', 'Před servisem'], ['out', 'Po servisu']] as const).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={stage === v} onClick={() => setStage(v)}
                  className={`flex-1 h-7 text-[10px] uppercase tracking-widest border -ml-px first:ml-0 ${stage === v ? 'border-blue-500/60 bg-blue-600/15 text-blue-400 relative z-10' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-shrink-0 flex border-b border-[var(--border-strong)]" role="tablist" aria-label="Panel">
            {([['pos', 'Polohy', ListChecks], ['rec', 'Nahrávky', AudioLines]] as const).map(([v, l, Icon]) => (
              <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)}
                className={`flex-1 h-9 text-[10px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2 border-b-2 -mb-px ${tab === v ? 'border-blue-500 text-[var(--text-main)]' : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
                <Icon className="w-3.5 h-3.5" aria-hidden /> {l}
                {v === 'rec' && recCount ? <span className="text-red-500 animate-pulse" aria-label="nahrává se">{recCount}</span> : null}
              </button>
            ))}
          </div>

          {/* Oba panely zůstávají připojené (skryté), aby běžící měření poloh nebo nahrávání nezmizelo. */}
          <div className="p-3 fit:flex-1 fit:min-h-0 fit:overflow-y-auto no-scrollbar flex flex-col">
            <div className={tab === 'pos' ? 'flex-1 flex flex-col' : 'hidden'} role="tabpanel" aria-label="Polohy">
              <PositionsPanel order={order} stage={stage} state={online ? state : null} ensureListening={ensureListening} onSaved={onSaved} />
            </div>
            <div className={tab === 'rec' ? '' : 'hidden'} role="tabpanel" aria-label="Nahrávky">
              <RecordingsPanel orderId={orderId} status={status} online={online} ensureListening={ensureListening} refreshStatus={refreshStatus}
                liftAngle={status?.settings.liftAngle ?? null} bph={status?.settings.bph ?? 'auto'} />
            </div>
          </div>
        </section>
      </div>

      <SettingsDrawer open={settingsOpen} onClose={closeSettings} status={status} busy={busy || !online} onSettings={applySettings} />
    </div>
  );
}

/** Špička vstupu (dBFS) za poslední 0,5 s; červeně při přebuzení. */
function LevelMeter({ db, clipping }: { db: number | null; clipping: boolean }) {
  const frac = db == null ? 0 : Math.max(0, Math.min(1, (db + 60) / 60));
  return (
    <div className="flex items-center gap-2" title="Úroveň vstupu (dBFS)">
      <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Vstup</span>
      <div className="relative w-28 h-2 bg-[var(--border-soft)] overflow-hidden" role="meter" aria-label="Úroveň vstupu" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={db ?? -60}>
        <div className={`absolute inset-y-0 left-0 transition-[width] duration-100 ${clipping ? 'bg-red-500' : frac > 0.85 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${frac * 100}%` }} />
      </div>
      <span className={`text-[10px] font-mono w-14 ${clipping ? 'text-red-400 font-semibold' : 'text-[var(--text-muted)]'}`}>{clipping ? 'PŘEBUZENO' : db == null ? '—' : `${db.toFixed(0)} dB`}</span>
    </div>
  );
}

/** Rámeček pro plátno: plátno vyplní přesně zbylou plochu (i v pružném rozvržení). */
function Plot({ className, children }: { className: string; children: React.ReactNode }) {
  return <div className={`relative ${className}`}><div className="absolute inset-1.5">{children}</div></div>;
}
