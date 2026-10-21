'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Play, 
  Square, 
  Clock, 
  Video, 
  Sparkles, 
  Scissors, 
  CheckCircle2, 
  AlertCircle, 
  Layers, 
  Download, 
  RotateCcw,
  Volume2,
  Sliders,
  ChevronRight,
  Flame,
  Check
} from 'lucide-react';

interface OrderItem {
  id: number;
  znacka: string;
  model: string | null;
  kalibr: string | null;
  material_pouzdra: string;
  stav: string;
  zakaznikJmeno: string;
  slug: string;
  folderPath: string;
  hasVideo: boolean;
  videoCount: number;
  primaryVideoPath: string | null;
  hasTimestamps: boolean;
  timestampsCount: number;
  timestamps: Array<{ start_sec: number; end_sec: number; duration_sec: number }> | null;
  lastRender: string | null;
  marketingAssets: any[];
}

interface ActionInterval {
  index: number;
  state: 'ACTION';
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  note?: string;
}

type TabType = 'recorder' | 'cutter';
type RecorderState = 'IDLE' | 'COUNTDOWN' | 'RECORDING' | 'FINISHED';

// Web Audio API tone generator
function playTone(freq = 1000, duration = 0.08, type: OscillatorType = 'sine') {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch {
    // Ignore audio errors
  }
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 10);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms}`;
}

export default function StudioPage() {
  const [activeTab, setActiveTab] = useState<TabType>('recorder');
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [loadingOrders, setLoadingOrders] = useState(true);

  // Recorder State
  const [recorderState, setRecorderState] = useState<RecorderState>('IDLE');
  const [countdown, setCountdown] = useState(10);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isActionActive, setIsActionActive] = useState(false);
  const [actionStartTime, setActionStartTime] = useState<number | null>(null);
  const [intervals, setIntervals] = useState<ActionInterval[]>([]);
  const [isLatchingMode, setIsLatchingMode] = useState(false); // Hold vs Toggle
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // Cutter / Render State
  const [material, setMaterial] = useState<'steel' | 'gold' | 'titanium'>('steel');
  const [targetSeconds, setTargetSeconds] = useState<number>(60);
  const [selectedHookIndex, setSelectedHookIndex] = useState<number>(0);
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState<string>('');
  const [renderResult, setRenderResult] = useState<any>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const sessionStartRef = useRef<number>(0);
  const actionStartRef = useRef<number | null>(null);

  // Load orders from Studio API
  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/media/studio');
      const data = await res.json();
      if (data.success && Array.isArray(data.orders)) {
        setOrders(data.orders);
        if (data.orders.length > 0 && !selectedOrderId) {
          setSelectedOrderId(data.orders[0].id);
          // Set initial material
          const mat = data.orders[0].material_pouzdra?.toLowerCase() || '';
          if (mat.includes('zlat') || mat.includes('gold')) setMaterial('gold');
          else if (mat.includes('titan')) setMaterial('titanium');
          else setMaterial('steel');
        }
      }
    } catch (err) {
      console.error('Failed to load studio orders', err);
    } finally {
      setLoadingOrders(false);
    }
  }, [selectedOrderId]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const selectedOrder = orders.find(o => o.id === selectedOrderId);

  // Synchronized Countdown (10 -> 0)
  const startCountdown = () => {
    setRecorderState('COUNTDOWN');
    setCountdown(10);
    setIntervals([]);
    setElapsedSeconds(0);
    setSaveStatus(null);
    playTone(880, 0.08);

    let count = 10;
    const interval = setInterval(() => {
      count -= 1;
      setCountdown(count);
      if (count > 0) {
        playTone(880, 0.08);
      } else if (count === 0) {
        // Zero reached: START IPHONE RECORDING NOW
        playTone(1760, 0.25);
        clearInterval(interval);
        startLiveSession();
      }
    }, 1000);
  };

  // Live Session Started
  const startLiveSession = () => {
    setRecorderState('RECORDING');
    sessionStartRef.current = performance.now();
    actionStartRef.current = null;
    setIsActionActive(false);

    timerRef.current = setInterval(() => {
      const now = performance.now();
      const elapsed = (now - sessionStartRef.current) / 1000;
      setElapsedSeconds(elapsed);
    }, 100);
  };

  // Action Begin
  const startAction = useCallback(() => {
    if (recorderState !== 'RECORDING' || isActionActive) return;
    const now = performance.now();
    const relSec = (now - sessionStartRef.current) / 1000;
    actionStartRef.current = relSec;
    setActionStartTime(relSec);
    setIsActionActive(true);
    playTone(1760, 0.06);
  }, [recorderState, isActionActive]);

  // Action End
  const endAction = useCallback(() => {
    if (recorderState !== 'RECORDING' || !isActionActive || actionStartRef.current === null) return;
    const now = performance.now();
    const relSec = (now - sessionStartRef.current) / 1000;
    const dur = Math.max(0.1, relSec - actionStartRef.current);

    const newInterval: ActionInterval = {
      index: intervals.length,
      state: 'ACTION',
      start_sec: Number(actionStartRef.current.toFixed(3)),
      end_sec: Number(relSec.toFixed(3)),
      duration_sec: Number(dur.toFixed(3)),
      note: `Operace #${intervals.length + 1}`
    };

    setIntervals(prev => [...prev, newInterval]);
    setIsActionActive(false);
    actionStartRef.current = null;
    setActionStartTime(null);
    playTone(880, 0.06);
  }, [recorderState, isActionActive, intervals.length]);

  // Handle Spacebar & Pedal trigger
  useEffect(() => {
    if (recorderState !== 'RECORDING') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        if (isLatchingMode) {
          if (isActionActive) endAction();
          else startAction();
        } else {
          startAction();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!isLatchingMode) {
          endAction();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [recorderState, isActionActive, isLatchingMode, startAction, endAction]);

  // Finish session & persist to backend
  const finishSession = async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (isActionActive) {
      endAction();
    }
    setRecorderState('FINISHED');

    if (!selectedOrder) return;

    setSaveStatus('Ukládám časové značky...');
    try {
      const res = await fetch('/api/media/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: selectedOrder.id,
          slug: selectedOrder.slug,
          intervals,
          totalDuration: elapsedSeconds
        })
      });
      const data = await res.json();
      if (data.success) {
        setSaveStatus(`Uloženo ${intervals.length} momentů akce.`);
        await loadOrders();
      } else {
        setSaveStatus(`Chyba: ${data.error}`);
      }
    } catch (err: any) {
      setSaveStatus(`Chyba sítě: ${err?.message}`);
    }
  };

  // Reset recorder session
  const resetSession = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecorderState('IDLE');
    setElapsedSeconds(0);
    setIntervals([]);
    setIsActionActive(false);
    setSaveStatus(null);
  };

  // Trigger Reel Cut & Master Render
  const handleRenderReel = async () => {
    if (!selectedOrder) return;
    setIsRendering(true);
    setRenderError(null);
    setRenderResult(null);
    setRenderProgress('Inicializuji video pipeline...');

    try {
      setRenderProgress('Spouštím optický tok, 3D LUT grading a ASMR mastering...');
      const res = await fetch('/api/media/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: selectedOrder.id,
          slug: selectedOrder.slug,
          material,
          targetSeconds,
          hookIndex: selectedHookIndex
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Renderování selhalo');
      }

      setRenderResult(data);
      await loadOrders();
    } catch (err: any) {
      setRenderError(err.message || 'Nastala chyba při zpracování');
    } finally {
      setIsRendering(false);
      setRenderProgress('');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--border-color)] pb-5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-light tracking-[0.2em] text-[var(--text-main)] uppercase">
              Studio & Autonomní Střižna
            </h1>
            <span className="text-[10px] tracking-widest px-2.5 py-0.5 rounded border border-blue-500/40 text-blue-400 bg-blue-950/20 uppercase font-mono">
              Atelier v2.4
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)] tracking-wider mt-1">
            Synchronizovaný záznamník montáže, pedálové značkování a kinematografický master.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-1 p-1 bg-[var(--bg-main)] border border-[var(--border-color)] rounded">
          <button
            onClick={() => setActiveTab('recorder')}
            className={`flex items-center gap-2 px-4 py-2 text-xs tracking-widest uppercase transition-all ${
              activeTab === 'recorder'
                ? 'bg-blue-600 text-white shadow-sm font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            1. Záznamník dílny
          </button>
          <button
            onClick={() => setActiveTab('cutter')}
            className={`flex items-center gap-2 px-4 py-2 text-xs tracking-widest uppercase transition-all ${
              activeTab === 'cutter'
                ? 'bg-blue-600 text-white shadow-sm font-semibold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            2. Střižna & Reels
          </button>
        </div>
      </div>

      {/* Order Selector Bar */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-3">
          <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] whitespace-nowrap">
            Aktivní zakázka:
          </label>
          <select
            value={selectedOrderId || ''}
            onChange={(e) => {
              const val = Number(e.target.value);
              setSelectedOrderId(val);
              const found = orders.find(o => o.id === val);
              if (found) {
                const mat = found.material_pouzdra?.toLowerCase() || '';
                if (mat.includes('zlat') || mat.includes('gold')) setMaterial('gold');
                else if (mat.includes('titan')) setMaterial('titanium');
                else setMaterial('steel');
              }
            }}
            disabled={recorderState === 'RECORDING' || recorderState === 'COUNTDOWN'}
            className="flex-1 bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-main)] px-3 py-2 text-xs tracking-wide rounded focus:outline-none focus:border-blue-500"
          >
            {loadingOrders ? (
              <option>Načítám zakázky...</option>
            ) : orders.length === 0 ? (
              <option>Žádné aktivní zakázky</option>
            ) : (
              orders.map((o) => (
                <option key={o.id} value={o.id}>
                  #{String(o.id).padStart(4, '0')} — {o.znacka} {o.model || ''} ({o.zakaznikJmeno}) • {o.material_pouzdra || 'Ocel'}
                </option>
              ))
            )}
          </select>
        </div>

        {selectedOrder && (
          <div className="flex items-center gap-3 text-xs tracking-widest">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[10px] ${
              selectedOrder.hasVideo
                ? 'border-emerald-500/40 text-emerald-400 bg-emerald-950/20'
                : 'border-amber-500/40 text-amber-400 bg-amber-950/20'
            }`}>
              <Video className="w-3 h-3" />
              {selectedOrder.hasVideo ? 'Raw footage OK' : 'Čeká na video'}
            </span>

            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-[10px] ${
              selectedOrder.hasTimestamps
                ? 'border-blue-500/40 text-blue-400 bg-blue-950/20'
                : 'border-[var(--border-color)] text-[var(--text-muted)] bg-[var(--bg-main)]'
            }`}>
              <Clock className="w-3 h-3" />
              {selectedOrder.hasTimestamps ? `${selectedOrder.timestampsCount} momentů` : '0 momentů'}
            </span>
          </div>
        )}
      </div>

      {/* TAB 1: WORKSHOP ACTION RECORDER */}
      {activeTab === 'recorder' && (
        <div className="space-y-6">
          {/* Main Recording Console */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-6 md:p-8">
            {/* Top State Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-color)] pb-6 mb-8">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                  Režim synchronizace
                </span>
                <h3 className="text-sm font-semibold tracking-wider text-[var(--text-main)] uppercase mt-0.5">
                  Přesný časový kód (00:00:00 = Start iPhonu)
                </h3>
              </div>

              {/* Mode switch (Hold vs Toggle) */}
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-[var(--text-muted)]">Režim tlačítka:</span>
                <button
                  type="button"
                  onClick={() => setIsLatchingMode(!isLatchingMode)}
                  disabled={recorderState === 'RECORDING'}
                  className={`px-3 py-1 text-[10px] uppercase tracking-widest border rounded transition-colors ${
                    isLatchingMode
                      ? 'border-blue-500 bg-blue-950/30 text-blue-400'
                      : 'border-[var(--border-color)] text-[var(--text-faint)]'
                  }`}
                >
                  {isLatchingMode ? 'Přepínač (klik = start/stop)' : 'Držení (stiskni a drž)'}
                </button>
              </div>
            </div>

            {/* STATE: IDLE */}
            {recorderState === 'IDLE' && (
              <div className="flex flex-col items-center justify-center py-12 text-center max-w-xl mx-auto">
                <div className="w-16 h-16 rounded-full border border-blue-500/30 bg-blue-950/20 flex items-center justify-center text-blue-400 mb-6">
                  <Play className="w-7 h-7 ml-1" />
                </div>
                <h2 className="text-lg font-light tracking-[0.2em] text-[var(--text-main)] uppercase mb-2">
                  Připraveno ke spuštění
                </h2>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed mb-8">
                  Kliknutím spustíte 10sekundový synchronizovaný odpočet s akustickým signálem. 
                  Ve vteřině 0 stiskněte spoušť nahrávání na iPhonu. Čas 00:00 na telefonu se přesně shodne s časovou osou Ateliéru.
                </p>

                <button
                  onClick={startCountdown}
                  className="w-full sm:w-auto px-8 py-4 bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs tracking-[0.2em] uppercase rounded shadow-lg transition-transform active:scale-95 flex items-center justify-center gap-3"
                >
                  <Play className="w-4 h-4 fill-white" />
                  Spustit odpočet a záznam
                </button>
              </div>
            )}

            {/* STATE: COUNTDOWN */}
            {recorderState === 'COUNTDOWN' && (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="text-[10px] tracking-[0.3em] uppercase text-blue-400 font-mono mb-4 animate-pulse">
                  Synchronizace se spouští iPhonu
                </div>
                <div className="text-8xl md:text-9xl font-mono font-light text-[var(--text-main)] tracking-tighter mb-6">
                  {countdown === 0 ? 'START' : countdown}
                </div>
                <p className="text-xs text-[var(--text-muted)] uppercase tracking-widest">
                  {countdown === 0 ? 'Stiskněte nahrávání na telefonu!' : 'Připravte iPhone na držák...'}
                </p>
              </div>
            )}

            {/* STATE: RECORDING */}
            {recorderState === 'RECORDING' && (
              <div className="space-y-8">
                {/* Timer Display */}
                <div className="flex flex-col items-center justify-center">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
                    <span className="text-[11px] font-mono tracking-widest uppercase text-red-400">
                      Záznam aktivní
                    </span>
                  </div>
                  <div className="text-5xl md:text-7xl font-mono font-light tracking-wider text-[var(--text-main)]">
                    {formatTime(elapsedSeconds)}
                  </div>
                </div>

                {/* GIANT ACTION BUTTON (CLICK / TOUCH / SPACEBAR / PEDAL) */}
                <div className="flex flex-col items-center justify-center">
                  <button
                    type="button"
                    onMouseDown={() => {
                      if (isLatchingMode) {
                        if (isActionActive) endAction();
                        else startAction();
                      } else {
                        startAction();
                      }
                    }}
                    onMouseUp={() => {
                      if (!isLatchingMode) endAction();
                    }}
                    onTouchStart={(e) => {
                      e.preventDefault();
                      if (isLatchingMode) {
                        if (isActionActive) endAction();
                        else startAction();
                      } else {
                        startAction();
                      }
                    }}
                    onTouchEnd={(e) => {
                      e.preventDefault();
                      if (!isLatchingMode) endAction();
                    }}
                    className={`w-full max-w-2xl h-44 md:h-52 rounded-xl border-2 transition-all duration-150 select-none flex flex-col items-center justify-center p-6 cursor-pointer text-center ${
                      isActionActive
                        ? 'border-amber-400 bg-amber-950/40 shadow-[0_0_40px_rgba(245,158,11,0.3)] scale-[0.99]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-main)] hover:border-blue-500/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <span className={`w-3.5 h-3.5 rounded-full ${
                        isActionActive ? 'bg-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.8)]' : 'bg-slate-600'
                      }`} />
                      <span className={`text-xs uppercase tracking-[0.25em] font-mono ${
                        isActionActive ? 'text-amber-400 font-bold' : 'text-[var(--text-muted)]'
                      }`}>
                        {isActionActive ? 'PROBÍHÁ ZÁZNAM AKCE' : 'KLIDOVÝ STAV / ČEKÁNÍ'}
                      </span>
                    </div>

                    <div className="text-lg md:text-xl font-medium tracking-[0.2em] uppercase text-[var(--text-main)]">
                      {isActionActive ? 'Uvolněním ukončíte segment' : 'Držte během montáže dílu'}
                    </div>

                    <div className="text-[10px] text-[var(--text-faint)] tracking-widest uppercase mt-3">
                      Klávesa Mezerník • Myš / Dotyk • USB Nožní pedál
                    </div>

                    {isActionActive && actionStartTime !== null && (
                      <div className="mt-3 font-mono text-sm text-amber-300">
                        Doba trvání úkonu: {(elapsedSeconds - actionStartTime).toFixed(1)}s
                      </div>
                    )}
                  </button>
                </div>

                {/* Live Timeline & Counter */}
                <div className="space-y-3 max-w-2xl mx-auto">
                  <div className="flex items-center justify-between text-xs tracking-widest text-[var(--text-muted)] uppercase">
                    <span>Zaznamenané momenty ({intervals.length})</span>
                    <span>Celkem akce: {intervals.reduce((a, b) => a + b.duration_sec, 0).toFixed(1)}s</span>
                  </div>

                  {/* Horizontal mini timeline */}
                  <div className="h-4 bg-[var(--bg-main)] border border-[var(--border-color)] rounded relative overflow-hidden">
                    {intervals.map((iv, idx) => {
                      const leftPct = (iv.start_sec / Math.max(elapsedSeconds, 1)) * 100;
                      const widthPct = (iv.duration_sec / Math.max(elapsedSeconds, 1)) * 100;
                      return (
                        <div
                          key={idx}
                          style={{ left: `${leftPct}%`, width: `${Math.max(1, widthPct)}%` }}
                          className="absolute top-0 bottom-0 bg-amber-500 border-r border-amber-300/40"
                          title={`#${idx + 1}: ${iv.start_sec}s - ${iv.end_sec}s`}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Control Actions */}
                <div className="flex items-center justify-center gap-4 pt-4">
                  <button
                    onClick={finishSession}
                    className="px-6 py-3 bg-red-600 hover:bg-red-500 text-white text-xs tracking-widest uppercase font-medium rounded shadow transition-colors flex items-center gap-2"
                  >
                    <Square className="w-3.5 h-3.5 fill-white" />
                    Ukončit a uložit záznam
                  </button>
                  <button
                    onClick={resetSession}
                    className="px-5 py-3 border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] text-xs tracking-widest uppercase rounded transition-colors"
                  >
                    Zrušit
                  </button>
                </div>
              </div>
            )}

            {/* STATE: FINISHED */}
            {recorderState === 'FINISHED' && (
              <div className="space-y-6 max-w-xl mx-auto text-center py-6">
                <div className="w-12 h-12 rounded-full border border-emerald-500/40 bg-emerald-950/20 text-emerald-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>

                <div>
                  <h3 className="text-base font-light tracking-[0.2em] uppercase text-[var(--text-main)]">
                    Záznam byl úspěšně zpracován
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] tracking-wider mt-1 font-mono">
                    {intervals.length} momentů akce • Celkový čas: {formatTime(elapsedSeconds)}
                  </p>
                </div>

                {saveStatus && (
                  <div className="p-3 bg-[var(--bg-main)] border border-[var(--border-color)] text-xs font-mono text-emerald-400 rounded">
                    {saveStatus}
                  </div>
                )}

                <div className="flex items-center justify-center gap-4 pt-4">
                  <button
                    onClick={() => setActiveTab('cutter')}
                    className="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white text-xs tracking-widest uppercase font-medium rounded shadow flex items-center gap-2"
                  >
                    <Scissors className="w-4 h-4" />
                    Přejít do střižny a vytvořit Reel
                  </button>

                  <button
                    onClick={resetSession}
                    className="px-5 py-3 border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] text-xs tracking-widest uppercase rounded"
                  >
                    Nový záznam
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Action Blocks List Table */}
          {intervals.length > 0 && (
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-6">
              <h3 className="text-xs uppercase tracking-[0.2em] text-[var(--text-main)] mb-4">
                Časová osa momentů montáže
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-color)] text-[var(--text-muted)] uppercase tracking-wider text-[10px]">
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Start</th>
                      <th className="py-2.5 px-3">Konec</th>
                      <th className="py-2.5 px-3">Trvání</th>
                      <th className="py-2.5 px-3">Typ operace</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-color)] font-mono text-[11px]">
                    {intervals.map((iv, idx) => (
                      <tr key={idx} className="hover:bg-[var(--bg-hover)]">
                        <td className="py-2.5 px-3 text-amber-400">#{String(idx + 1).padStart(2, '0')}</td>
                        <td className="py-2.5 px-3">{formatTime(iv.start_sec)}</td>
                        <td className="py-2.5 px-3">{formatTime(iv.end_sec)}</td>
                        <td className="py-2.5 px-3 font-semibold text-[var(--text-main)]">{iv.duration_sec}s</td>
                        <td className="py-2.5 px-3 font-sans text-xs text-[var(--text-muted)]">
                          Montážní zásah / Pinzeta
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: AUTONOMOUS CUTTER & REELS */}
      {activeTab === 'cutter' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Settings Column */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-6 space-y-6">
              <div className="border-b border-[var(--border-color)] pb-4">
                <span className="text-[10px] uppercase tracking-widest text-blue-400 font-mono">
                  Parametry střihu
                </span>
                <h3 className="text-sm font-semibold tracking-wider text-[var(--text-main)] uppercase mt-0.5">
                  Autonomní konfigurace
                </h3>
              </div>

              {/* Material LUT Selection */}
              <div className="space-y-2">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                  3D LUT Grading (Materiál pouzdra):
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'steel', label: 'Ocel', desc: 'Steel & Ruby' },
                    { id: 'gold', label: '18K Zlato', desc: 'Warm Amber' },
                    { id: 'titanium', label: 'Titan', desc: 'Matte Stealth' }
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMaterial(m.id as any)}
                      className={`p-3 text-left border rounded transition-colors ${
                        material === m.id
                          ? 'border-blue-500 bg-blue-950/20 text-white font-medium'
                          : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="text-xs uppercase tracking-wider">{m.label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Duration */}
              <div className="space-y-2">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                  Cílová délka Reelu:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { sec: 30, label: '30s', desc: 'Dynamický' },
                    { sec: 45, label: '45s', desc: 'Vyvážený' },
                    { sec: 60, label: '60s', desc: 'Příběh' }
                  ].map((d) => (
                    <button
                      key={d.sec}
                      type="button"
                      onClick={() => setTargetSeconds(d.sec)}
                      className={`p-3 text-left border rounded transition-colors ${
                        targetSeconds === d.sec
                          ? 'border-blue-500 bg-blue-950/20 text-white font-medium'
                          : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="text-xs uppercase tracking-wider">{d.label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5">{d.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Super Hook Selection */}
              <div className="space-y-2">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                  Super Hook na začátek (0:00):
                </label>
                <select
                  value={selectedHookIndex}
                  onChange={(e) => setSelectedHookIndex(Number(e.target.value))}
                  className="w-full bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-main)] px-3 py-2 text-xs tracking-wide rounded focus:outline-none focus:border-blue-500"
                >
                  <option value={0}>Hook #01 (Doporučeno — Nejvyšší akční skóre)</option>
                  <option value={1}>Hook #02 (Alternativní montážní vrchol)</option>
                  <option value={2}>Hook #03 (Zkouška chodu / Setrvačka)</option>
                  <option value={3}>Hook #04 (Usazení můstku)</option>
                  <option value={4}>Hook #05 (Finální inspekce)</option>
                </select>
              </div>

              {/* Audio & Master Specs */}
              <div className="p-4 bg-[var(--bg-main)] border border-[var(--border-color)] rounded space-y-2 text-[10px] font-mono text-[var(--text-muted)]">
                <div className="flex items-center justify-between">
                  <span>ASMR MASTERING:</span>
                  <span className="text-emerald-400">AKTIVNÍ (-16 LUFS)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>MIKRO-ZOOMY:</span>
                  <span className="text-emerald-400">1.00x → 1.055x</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>A/V SYNC DRIFT:</span>
                  <span className="text-emerald-400">0.00 ms (ATEMPO CHAIN)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>FORMÁT VÝSTUPU:</span>
                  <span className="text-[var(--text-main)]">1080x1920 (9:16) 30 FPS</span>
                </div>
              </div>

              {/* Render Button */}
              <button
                type="button"
                onClick={handleRenderReel}
                disabled={isRendering || !selectedOrder}
                className="w-full py-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-xs tracking-[0.2em] uppercase rounded shadow-lg transition-transform active:scale-95 flex items-center justify-center gap-3"
              >
                {isRendering ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Zpracovávám Reel...
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4" />
                    Sestříhat a vyrenderovat Reel
                  </>
                )}
              </button>

              {renderProgress && (
                <div className="text-[11px] font-mono text-blue-400 animate-pulse text-center">
                  {renderProgress}
                </div>
              )}

              {renderError && (
                <div className="p-3 bg-red-950/20 border border-red-500/40 text-red-400 text-xs rounded">
                  {renderError}
                </div>
              )}
            </div>
          </div>

          {/* Video Preview Column */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-6 flex flex-col items-center justify-center min-h-[480px]">
              {renderResult?.videoUrl || selectedOrder?.lastRender ? (
                <div className="w-full max-w-[340px] flex flex-col items-center space-y-4">
                  <div className="w-full aspect-[9/16] bg-black rounded-lg overflow-hidden border border-[var(--border-color)] shadow-2xl relative">
                    <video
                      controls
                      autoPlay
                      playsInline
                      className="w-full h-full object-cover"
                      src={
                        renderResult?.videoUrl ||
                        `/api/media/video?path=${encodeURIComponent(selectedOrder?.lastRender || '')}`
                      }
                    />
                  </div>

                  <div className="w-full flex items-center justify-between gap-2 pt-2">
                    <a
                      href={
                        renderResult?.videoUrl ||
                        `/api/media/video?path=${encodeURIComponent(selectedOrder?.lastRender || '')}`
                      }
                      download={`reel_${selectedOrder?.slug || 'master'}.mp4`}
                      className="flex-1 py-2.5 px-3 bg-[var(--bg-main)] border border-[var(--border-color)] hover:border-blue-500 text-[var(--text-main)] text-[11px] uppercase tracking-wider rounded text-center flex items-center justify-center gap-2"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Stáhnout MP4
                    </a>

                    <a
                      href="/media"
                      className="flex-1 py-2.5 px-3 bg-blue-600 hover:bg-blue-500 text-white text-[11px] uppercase tracking-wider rounded text-center font-medium flex items-center justify-center gap-2"
                    >
                      IG Návrhy
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="text-center py-16 px-4">
                  <div className="w-16 h-16 rounded-full border border-[var(--border-color)] bg-[var(--bg-main)] flex items-center justify-center text-[var(--text-faint)] mx-auto mb-4">
                    <Video className="w-7 h-7" />
                  </div>
                  <h4 className="text-xs uppercase tracking-[0.2em] text-[var(--text-main)] mb-1">
                    Náhled vyrenderovaného Reelu
                  </h4>
                  <p className="text-[11px] text-[var(--text-muted)] max-w-sm mx-auto">
                    Po kliknutí na „Sestříhat a vyrenderovat Reel“ se zde zobrazí vertikální 9:16 master video připravené pro Instagram.
                  </p>
                </div>
              )}
            </div>

            {/* Render Details Card */}
            {renderResult?.cutter && (
              <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-5 space-y-3 font-mono text-xs">
                <div className="text-[10px] uppercase tracking-widest text-emerald-400 font-sans">
                  Výsledek renderování
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Délka</div>
                    <div className="text-sm text-[var(--text-main)]">{renderResult.cutter.duration_sec}s</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Počet střihů</div>
                    <div className="text-sm text-[var(--text-main)]">{renderResult.cutter.cuts_count}</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Doba renderu</div>
                    <div className="text-sm text-[var(--text-main)]">{renderResult.cutter.render_time_sec}s</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">3D LUT</div>
                    <div className="text-sm text-amber-400 capitalize">{renderResult.cutter.material}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
