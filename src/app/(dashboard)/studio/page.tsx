'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Play, 
  Square, 
  Clock, 
  Video, 
  Scissors, 
  CheckCircle2, 
  Download, 
  ChevronRight,
  RefreshCw,
  Film
} from 'lucide-react';
import { playSyncChirp, unlockSyncAudio } from '@/lib/syncChirp';
import { DEFAULT_REEL_SECONDS } from '@/lib/servicePhases';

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
interface RecordingOption { id: number; label: string; stav: string; znacek: number; ready: boolean }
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
    // Ignore audio context errors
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
  const [isLatchingMode, setIsLatchingMode] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // Cutter / Render State
  const [material, setMaterial] = useState<'steel' | 'gold' | 'titanium'>('steel');
  const [targetSeconds, setTargetSeconds] = useState<number>(DEFAULT_REEL_SECONDS);
  const [template, setTemplate] = useState<'servis' | 'asmr'>('servis');
  const [ending, setEnding] = useState<'card' | 'loop'>('card');
  const [selectedHookIndex, setSelectedHookIndex] = useState<number>(0);
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState<string>('');
  const [renderResult, setRenderResult] = useState<any>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const sessionStartRef = useRef<number>(0);
  const actionStartRef = useRef<number | null>(null);
  // Značky do Hubu: ukládají se hned při stisku (čas PC okamžiku synchronizačního pípnutí).
  const markerIdRef = useRef<Promise<number | null> | null>(null);
  const [markerSync, setMarkerSync] = useState<{ saved: number; error: string | null }>({ saved: 0, error: null });
  const orderIdRef = useRef<number | null>(null);
  // Natáčení: každé spuštění Studia je samostatný záznam s názvem (Demontáž, Montáž…).
  const [sessionName, setSessionName] = useState('');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const recordingIdRef = useRef<number | null>(null);
  const [discardArmed, setDiscardArmed] = useState(false);
  const [recordings, setRecordings] = useState<RecordingOption[]>([]);
  const [cutRecordingIds, setCutRecordingIds] = useState<number[]>([]);

  // Load orders from Studio API
  const loadOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/media/studio');
      const data = await res.json();
      if (data.success && Array.isArray(data.orders)) {
        setOrders(data.orders);
        setSelectedOrderId(prev => {
          if (prev !== null) return prev;
          if (data.orders.length > 0) {
            const first = data.orders[0];
            const mat = first.material_pouzdra?.toLowerCase() || '';
            if (mat.includes('zlat') || mat.includes('gold')) setMaterial('gold');
            else if (mat.includes('titan')) setMaterial('titanium');
            else setMaterial('steel');
            return first.id;
          }
          return null;
        });
      }
    } catch (err) {
      console.error('Failed to load studio orders', err);
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    // Načtení zakázek při mountu (setState až po await fetch).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadOrders();
  }, [loadOrders]);

  const selectedOrder = orders.find(o => o.id === selectedOrderId);
  useEffect(() => { orderIdRef.current = selectedOrderId; }, [selectedOrderId]);

  /** Natáčení vybrané zakázky (pro výběr ve střižně). */
  const loadRecordings = useCallback(async (orderId: number | null) => {
    if (!orderId) { setRecordings([]); return; }
    try {
      const r = await fetch(`/api/recordings?orderId=${orderId}`);
      if (!r.ok) return;
      const d = await r.json();
      const list: RecordingOption[] = (d.recordings ?? []).map((z: { id: number; label: string; stav: string; znacek: number; soubory: { stav: string }[] }) => ({
        id: z.id, label: z.label, stav: z.stav, znacek: z.znacek, ready: z.soubory.some(f => f.stav === 'READY'),
      }));
      setRecordings(list);
      // Výběr zůstane (bez smazaných); prázdný → nejnovější připravené natáčení.
      setCutRecordingIds(prev => {
        const kept = prev.filter(id => list.some(z => z.id === id && z.ready));
        if (kept.length) return kept;
        const first = list.find(z => z.ready);
        return first ? [first.id] : [];
      });
    } catch { /* offline — výběr zůstane */ }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRecordings(selectedOrderId);
  }, [selectedOrderId, activeTab, loadRecordings]);

  /** Začátek akce → POST značky; vrací promise s ID (konec akce na něj počká). */
  const saveMarkerStart = (startMs: number) => {
    const orderId = orderIdRef.current;
    if (!orderId) return null;
    return fetch('/api/studio/markers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, zaznamId: recordingIdRef.current, start_ms: startMs }),
    })
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        setMarkerSync(m => ({ saved: m.saved + 1, error: null }));
        return d.marker.id as number;
      })
      .catch(err => { setMarkerSync(m => ({ ...m, error: `Značka se neuložila: ${err.message}` })); return null; });
  };

  const saveMarkerEnd = (pending: Promise<number | null> | null, endMs: number) => {
    pending?.then(id => {
      if (!id) return;
      fetch('/api/studio/markers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, konec_ms: endMs }),
      }).catch(err => setMarkerSync(m => ({ ...m, error: `Konec značky se neuložil: ${err.message}` })));
    });
  };

  // Synchronized Countdown (10 -> 0)
  const startCountdown = async () => {
    void unlockSyncAudio(); // klik = gesto → prohlížeč pustí zvuk pro synchronizační pípnutí
    if (!selectedOrderId) return;
    setSessionError(null);
    setDiscardArmed(false);
    try {
      const r = await fetch('/api/recordings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: selectedOrderId, nazev: sessionName, studio: true }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      recordingIdRef.current = d.recording.id;
    } catch (err) {
      setSessionError(`Natáčení se nepodařilo založit: ${(err as Error).message}`);
      return;
    }
    setMarkerSync({ saved: 0, error: null });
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
    // Místo slyšitelného tónu (ničil by zvuk videa) téměř neslyšitelné pípnutí 17,5–19,5 kHz.
    markerIdRef.current = saveMarkerStart(playSyncChirp());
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
    saveMarkerEnd(markerIdRef.current, playSyncChirp());
    markerIdRef.current = null;
  }, [recorderState, isActionActive, intervals.length]);

  // Handle Spacebar & Pedal trigger (prevent scroll in all states and handle foot pedal)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && (
        target.tagName === 'INPUT' || 
        target.tagName === 'TEXTAREA' || 
        target.isContentEditable ||
        target.getAttribute('role') === 'textbox'
      );

      if (e.code === 'Space' || e.key === ' ') {
        if (!isInput) {
          // Unconditionally prevent browser scrolling down
          e.preventDefault();
        }

        if (e.repeat) return;

        if (!isInput && recorderState === 'RECORDING') {
          if (isLatchingMode) {
            if (isActionActive) endAction();
            else startAction();
          } else {
            startAction();
          }
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && (
        target.tagName === 'INPUT' || 
        target.tagName === 'TEXTAREA' || 
        target.isContentEditable ||
        target.getAttribute('role') === 'textbox'
      );

      if (e.code === 'Space' || e.key === ' ') {
        if (!isInput) {
          e.preventDefault();
        }

        if (!isInput && recorderState === 'RECORDING' && !isLatchingMode) {
          endAction();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    window.addEventListener('keyup', handleKeyUp, { passive: false });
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
    setDiscardArmed(false);
    if (recordingIdRef.current) {
      fetch(`/api/recordings/${recordingIdRef.current}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finished: true }),
      }).catch(() => {});
    }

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
    setDiscardArmed(false);
    recordingIdRef.current = null;
  };

  /** Omylem spuštěné / pokažené natáčení: smaže ho z Hubu i se značkami (první klik jen potvrzuje). */
  const discardSession = async () => {
    if (!discardArmed) { setDiscardArmed(true); return; }
    const id = recordingIdRef.current;
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    recordingIdRef.current = null; // další stisky už nic neuloží
    if (id) {
      try {
        const r = await fetch(`/api/recordings/${id}`, { method: 'DELETE' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      } catch (err) {
        setSessionError(`Natáčení se nepodařilo smazat: ${(err as Error).message} — smažte ho v detailu zakázky.`);
      }
    }
    resetSession();
    loadRecordings(selectedOrderId);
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
          recordingIds: cutRecordingIds.length ? cutRecordingIds : undefined,
          template,
          ending,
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
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 md:space-y-8 short:space-y-3">
      {/* Top Header - Unified luxury atelier styling */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Video className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            Studio & Reels
          </h1>
          <span className="hidden sm:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono">
            • Autonomní střižna & Záznamník
          </span>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={loadOrders}
            className="h-8 w-8 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center justify-center touch-manipulation"
            title="Aktualizovat data"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tabs Navigation - Perfectly Centered Swiss Atelier Bar */}
      <div className="flex items-stretch border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveTab('recorder')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap min-w-0 outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'recorder'
              ? 'border-blue-500 text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Clock className="w-3.5 h-3.5 flex-shrink-0" />
          <span>1. Záznamník dílny</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cutter')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap min-w-0 outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'cutter'
              ? 'border-blue-500 text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Scissors className="w-3.5 h-3.5 flex-shrink-0" />
          <span>2. Střižna & Reels</span>
        </button>
      </div>

      {/* Order Selector Bar */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-4 rounded-sm shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
          <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] whitespace-nowrap font-medium">
            Zakázka:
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
            className="w-full sm:flex-1 h-8 sm:h-9 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[var(--text-main)] px-3 text-xs tracking-wide rounded-sm focus:outline-none focus:border-blue-500 transition-colors"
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
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border font-mono text-[9px] uppercase tracking-[0.15em] ${
              selectedOrder.hasVideo
                ? 'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-400/70 dark:border-emerald-500/40'
                : 'bg-amber-100/90 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-400/70 dark:border-amber-500/40'
            }`}>
              <Video className="w-3 h-3 flex-shrink-0" />
              <span>{selectedOrder.hasVideo ? 'Video OK' : 'Čeká na video'}</span>
            </span>

            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm border font-mono text-[9px] uppercase tracking-[0.15em] ${
              selectedOrder.hasTimestamps
                ? 'bg-blue-100/90 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-400/70 dark:border-blue-500/40'
                : 'bg-slate-100 dark:bg-slate-800/50 text-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700'
            }`}>
              <Clock className="w-3 h-3 flex-shrink-0" />
              <span>{selectedOrder.hasTimestamps ? `${selectedOrder.timestampsCount} momentů` : '0 momentů'}</span>
            </span>
          </div>
        )}
      </div>

      {/* TAB 1: WORKSHOP ACTION RECORDER */}
      {activeTab === 'recorder' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Main Recording Console */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 sm:p-6 md:p-8 rounded-sm shadow-sm">
            {/* Top State Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-4 mb-6">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-mono">
                  Synchronizace iPhone
                </span>
                <h3 className="text-xs sm:text-sm font-semibold tracking-wider text-[var(--text-main)] uppercase mt-0.5">
                  Časový kód (00:00:00 = Spuštění nahrávání na telefonu)
                </h3>
              </div>

              {/* Mode switch (Hold vs Toggle) */}
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-[9px] sm:text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-mono">Režim:</span>
                <button
                  type="button"
                  onClick={() => setIsLatchingMode(!isLatchingMode)}
                  disabled={recorderState === 'RECORDING'}
                  title={isLatchingMode ? 'Režim přepínače: jedno stisknutí spustí, druhé zastaví' : 'Režim držení: nahrává se pouze při stisknutí pedálu'}
                  className={`h-8 px-3 min-w-[76px] text-[10px] sm:text-[11px] tracking-wide border rounded-sm transition-colors whitespace-nowrap flex items-center justify-center touch-manipulation font-mono font-medium ${
                    isLatchingMode
                      ? 'bg-blue-100/90 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-400/70 dark:border-blue-500/40'
                      : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {isLatchingMode ? 'Přepnout' : 'Držet'}
                </button>
              </div>
            </div>

            {/* STATE: IDLE */}
            {recorderState === 'IDLE' && (
              <div className="flex flex-col items-center justify-center py-8 sm:py-12 text-center max-w-xl mx-auto">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border border-blue-500/30 bg-blue-500/10 flex items-center justify-center text-blue-400 mb-5">
                  <Play className="w-6 h-6 sm:w-7 sm:h-7 ml-0.5" />
                </div>
                <h2 className="text-base sm:text-lg font-light tracking-[0.2em] text-[var(--text-main)] uppercase mb-2">
                  Připraveno ke spuštění
                </h2>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed mb-6 sm:mb-8 max-w-md">
                  Spusťte nahrávání na iPhonu. Každý stisk mezerníku pustí z repráků téměř neslyšitelné pípnutí,
                  podle kterého Hub značky po nahrání videa sám přesně srovná s časem ve videu — na přesném okamžiku spuštění nezáleží.
                </p>

                <div className="w-full max-w-md mb-5 space-y-2 text-left">
                  <label htmlFor="session-name" className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">
                    Co se natáčí (rozliší víc natáčení u jedné zakázky)
                  </label>
                  <input
                    id="session-name"
                    value={sessionName}
                    onChange={e => setSessionName(e.target.value)}
                    maxLength={60}
                    placeholder="např. Demontáž"
                    className="w-full h-9 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[var(--text-main)] px-3 text-xs rounded-sm focus:outline-none focus:border-blue-500"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {['Příjem', 'Demontáž', 'Čištění', 'Olejování', 'Montáž', 'Regulace', 'Hotové hodinky'].map(n => (
                      <button key={n} type="button" onClick={() => setSessionName(n)}
                        className={`px-2 py-1 text-[10px] border rounded-sm touch-manipulation ${sessionName === n ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)]' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}>
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                {sessionError && <p className="text-[11px] text-red-400 mb-3">{sessionError}</p>}

                <button
                  onClick={startCountdown}
                  disabled={!selectedOrderId}
                  className="w-full sm:w-auto h-10 sm:h-11 px-6 sm:px-8 disabled:opacity-50 bg-blue-600 hover:bg-blue-500 text-white font-medium text-[11px] tracking-[0.18em] uppercase rounded-sm shadow-sm transition-transform active:scale-95 flex items-center justify-center gap-2.5 touch-manipulation"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Spustit odpočet a záznam</span>
                </button>
              </div>
            )}

            {/* STATE: COUNTDOWN */}
            {recorderState === 'COUNTDOWN' && (
              <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
                <div className="text-[10px] tracking-[0.25em] uppercase text-blue-400 font-mono mb-3 animate-pulse">
                  Synchronizace se spouští iPhonu
                </div>
                <div className="text-7xl sm:text-9xl font-mono font-light text-[var(--text-main)] tracking-tighter mb-4 sm:mb-6">
                  {countdown === 0 ? 'START' : countdown}
                </div>
                <p className="text-xs text-[var(--text-muted)] uppercase tracking-widest font-mono">
                  {countdown === 0 ? 'Stiskněte nahrávání na telefonu!' : 'Připravte iPhone na držák...'}
                </p>
              </div>
            )}

            {/* STATE: RECORDING */}
            {recorderState === 'RECORDING' && (
              <div className="space-y-6 sm:space-y-8">
                {/* Timer Display */}
                <div className="flex flex-col items-center justify-center">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
                    <span className="text-[10px] sm:text-[11px] font-mono tracking-widest uppercase text-red-500 dark:text-red-400 font-semibold">
                      Záznam aktivní
                    </span>
                  </div>
                  <div className="text-4xl sm:text-6xl md:text-7xl font-mono font-light tracking-wider text-[var(--text-main)]">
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
                    className={`w-full max-w-2xl min-h-[110px] sm:min-h-[140px] md:min-h-[180px] p-4 sm:p-6 rounded-sm border-2 transition-all duration-150 select-none flex flex-col items-center justify-center cursor-pointer text-center touch-manipulation ${
                      isActionActive
                        ? 'border-amber-500 dark:border-amber-400 bg-amber-500/10 dark:bg-amber-950/40 shadow-[0_0_24px_color-mix(in_srgb,var(--color-amber-500)_25%,transparent)] scale-[0.99]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-main)] hover:border-blue-500/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2 sm:mb-3">
                      <span className={`w-3 h-3 rounded-full ${
                        isActionActive ? 'bg-amber-500 dark:bg-amber-400 shadow-[0_0_8px_color-mix(in_srgb,var(--color-amber-500)_80%,transparent)]' : 'bg-slate-400 dark:bg-slate-600'
                      }`} />
                      <span className={`text-[10px] sm:text-xs uppercase tracking-[0.2em] font-mono ${
                        isActionActive ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-[var(--text-muted)]'
                      }`}>
                        {isActionActive ? 'PROBÍHÁ ZÁZNAM AKCE' : 'KLIDOVÝ STAV / PŘESUN'}
                      </span>
                    </div>

                    <div className="text-sm sm:text-base md:text-lg font-medium tracking-[0.15em] uppercase text-[var(--text-main)]">
                      {isActionActive ? 'Uvolněním ukončíte segment' : 'Držte během montáže dílu'}
                    </div>

                    <div className="text-[9px] sm:text-[10px] text-[var(--text-faint)] tracking-widest uppercase mt-2">
                      Mezerník • Dotyk / Myš • USB Nožní pedál
                    </div>

                    {isActionActive && actionStartTime !== null && (
                      <div className="mt-2 font-mono text-xs sm:text-sm text-amber-600 dark:text-amber-300">
                        Trvání: {(elapsedSeconds - actionStartTime).toFixed(1)}s
                      </div>
                    )}
                  </button>
                </div>

                {/* Live Timeline & Counter */}
                <div className="space-y-2 max-w-2xl mx-auto">
                  <div className="flex items-center justify-between text-[10px] sm:text-xs tracking-wider text-[var(--text-muted)] uppercase font-mono">
                    <span>
                      Momenty ({intervals.length})
                      {markerSync.error
                        ? <span className="ml-2 text-red-400 normal-case tracking-normal">{markerSync.error}</span>
                        : markerSync.saved > 0 && <span className="ml-2 text-emerald-500 normal-case tracking-normal">· uloženo v Hubu {markerSync.saved}</span>}
                    </span>
                    <span>Celkem akce: {intervals.reduce((a, b) => a + b.duration_sec, 0).toFixed(1)}s</span>
                  </div>

                  {/* Horizontal mini timeline */}
                  <div className="h-3 sm:h-4 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm relative overflow-hidden">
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
                <div className="flex items-center justify-center gap-3 pt-2">
                  <button
                    onClick={finishSession}
                    className="h-9 sm:h-10 px-5 sm:px-6 bg-red-600 hover:bg-red-500 text-white text-[10px] sm:text-[11px] tracking-[0.15em] uppercase font-medium rounded-sm shadow-sm transition-colors flex items-center gap-2 touch-manipulation"
                  >
                    <Square className="w-3.5 h-3.5 fill-white" />
                    <span>Ukončit & Uložit</span>
                  </button>
                  <button
                    onClick={discardSession}
                    className={`h-9 sm:h-10 px-4 sm:px-5 border text-[10px] sm:text-[11px] tracking-[0.15em] uppercase rounded-sm transition-colors touch-manipulation ${discardArmed ? 'border-red-500 bg-red-500/15 text-red-400' : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[var(--text-main)]'}`}
                  >
                    {discardArmed ? 'Opravdu zahodit?' : 'Zahodit'}
                  </button>
                </div>
              </div>
            )}

            {/* STATE: FINISHED */}
            {recorderState === 'FINISHED' && (
              <div className="space-y-4 sm:space-y-6 max-w-xl mx-auto text-center py-4 sm:py-6">
                <div className="w-12 h-12 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>

                <div>
                  <h3 className="text-sm sm:text-base font-light tracking-[0.15em] uppercase text-[var(--text-main)]">
                    Záznam byl úspěšně zpracován
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] tracking-wider mt-1 font-mono">
                    {intervals.length} momentů akce • Celkový čas: {formatTime(elapsedSeconds)}
                  </p>
                </div>

                {saveStatus && (
                  <div className="p-3 bg-[var(--bg-main)] border border-[var(--border-color)] text-xs font-mono text-emerald-600 dark:text-emerald-400 rounded-sm">
                    {saveStatus}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <button
                    onClick={() => setActiveTab('cutter')}
                    className="w-full sm:w-auto h-9 sm:h-10 px-5 sm:px-6 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] tracking-[0.15em] uppercase font-medium rounded-sm shadow-sm flex items-center justify-center gap-2 touch-manipulation"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Přejít do střižny a vytvořit Reel</span>
                  </button>

                  <button
                    onClick={resetSession}
                    className="w-full sm:w-auto h-9 sm:h-10 px-4 sm:px-5 border border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] text-[10px] sm:text-[11px] tracking-[0.15em] uppercase rounded-sm touch-manipulation"
                  >
                    Nový záznam
                  </button>

                  <button
                    onClick={discardSession}
                    className={`w-full sm:w-auto h-9 sm:h-10 px-4 sm:px-5 border text-[10px] sm:text-[11px] tracking-[0.15em] uppercase rounded-sm touch-manipulation ${discardArmed ? 'border-red-500 bg-red-500/15 text-red-400' : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)]'}`}
                  >
                    {discardArmed ? 'Opravdu smazat natáčení?' : 'Smazat toto natáčení'}
                  </button>
                </div>
                {sessionError && <p className="text-[11px] text-red-400">{sessionError}</p>}
              </div>
            )}
          </div>

          {/* Action Blocks List Table */}
          {intervals.length > 0 && (
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 sm:p-6 rounded-sm shadow-sm">
              <h3 className="text-xs uppercase tracking-[0.15em] text-[var(--text-main)] font-semibold mb-3">
                Zaznamenané momenty montáže ({intervals.length})
              </h3>
              <div className="overflow-x-auto -mx-4 sm:mx-0">
                <table className="w-full text-left text-xs min-w-[320px]">
                  <thead>
                    <tr className="border-b border-[var(--border-color)] text-[var(--text-muted)] uppercase tracking-wider text-[9px] sm:text-[10px]">
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Start</th>
                      <th className="py-2 px-3">Konec</th>
                      <th className="py-2 px-3">Trvání</th>
                      <th className="py-2 px-3">Úkon</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-color)] font-mono text-[11px]">
                    {intervals.map((iv, idx) => (
                      <tr key={idx} className="hover:bg-[var(--bg-hover)] transition-colors">
                        <td className="py-2 px-3 text-amber-500 font-bold">#{String(idx + 1).padStart(2, '0')}</td>
                        <td className="py-2 px-3 text-[var(--text-main)]">{formatTime(iv.start_sec)}</td>
                        <td className="py-2 px-3 text-[var(--text-main)]">{formatTime(iv.end_sec)}</td>
                        <td className="py-2 px-3 font-semibold text-emerald-600 dark:text-emerald-400">{iv.duration_sec}s</td>
                        <td className="py-2 px-3 font-sans text-xs text-[var(--text-muted)]">
                          Montážní zásah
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          {/* Settings Column */}
          <div className="lg:col-span-5 space-y-4 sm:space-y-6">
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 sm:p-6 rounded-sm shadow-sm space-y-5">
              <div className="border-b border-[var(--border-color)] pb-3">
                <span className="text-[10px] uppercase tracking-widest text-blue-400 font-mono">
                  Parametry střihu
                </span>
                <h3 className="text-xs sm:text-sm font-semibold tracking-wider text-[var(--text-main)] uppercase mt-0.5">
                  Autonomní konfigurace
                </h3>
              </div>

              {/* Které natáčení */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">
                    Natáčení do reelu:
                  </span>
                  {recordings.filter(z => z.ready).length > 1 && (
                    <button
                      type="button"
                      onClick={() => setCutRecordingIds(recordings.filter(z => z.ready).map(z => z.id))}
                      className="text-[9.5px] uppercase tracking-widest text-blue-400 hover:underline touch-manipulation"
                    >
                      Celý servis
                    </button>
                  )}
                </div>
                {recordings.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-faint)]">Zakázka zatím nemá žádné natáčení.</p>
                ) : (
                  <div className="border border-[var(--border-color)] divide-y divide-[var(--border-color)] rounded-sm">
                    {/* Od nejstaršího: pořadí, ve kterém se v reelu objeví (podle času natáčení). */}
                    {[...recordings].reverse().map(z => {
                      const checked = cutRecordingIds.includes(z.id);
                      return (
                        <label
                          key={z.id}
                          className={`flex items-center gap-2.5 px-2.5 py-2 text-xs touch-manipulation ${z.ready ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : 'opacity-50'}`}
                        >
                          <input
                            type="checkbox"
                            disabled={!z.ready}
                            checked={checked}
                            onChange={() => setCutRecordingIds(prev => (checked ? prev.filter(id => id !== z.id) : [...prev, z.id]))}
                            className="accent-blue-500 w-4 h-4 flex-shrink-0"
                          />
                          <span className="min-w-0 flex-1 truncate text-[var(--text-main)]">{z.label}</span>
                          <span className="text-[10px] text-[var(--text-faint)] flex-shrink-0">
                            {z.ready ? `${z.znacek} značek` : z.stav === 'CEKA_NA_VIDEO' ? 'čeká na video' : 'připravuje se'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {cutRecordingIds.length > 1 && (
                  <p className="text-[10px] text-[var(--text-faint)]">
                    Akce ze všech vybraných natáčení půjdou v reelu za sebou podle času. Při víc natáčeních zvolte delší reel, ať se vejde víc záběrů.
                  </p>
                )}
              </div>

              {/* Šablona (fáze 3) */}
              <div className="space-y-1.5">
                <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">Šablona:</span>
                <div className="grid grid-cols-2 gap-2">
                  {([['servis', 'Servis', 'Dynamický příběh, popisky'], ['asmr', 'ASMR', 'Delší klidné záběry, zvuk vede']] as const).map(([id, label, desc]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTemplate(id)}
                      className={`p-2.5 sm:p-3 text-left border rounded-sm transition-colors touch-manipulation ${template === id ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)] font-semibold shadow-sm' : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}
                    >
                      <div className="text-[11px] sm:text-xs uppercase tracking-wider">{label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5 truncate">{desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Konec reelu */}
              <div className="space-y-1.5">
                <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">Konec videa:</span>
                <div className="grid grid-cols-2 gap-2">
                  {([['card', 'Závěrečná karta', 'Emblém, Aurivon a hodinky'], ['loop', 'Plynulá smyčka', 'Konec navazuje na začátek']] as const).map(([id, label, desc]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setEnding(id)}
                      className={`p-2.5 sm:p-3 text-left border rounded-sm transition-colors touch-manipulation ${ending === id ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)] font-semibold shadow-sm' : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'}`}
                    >
                      <div className="text-[11px] sm:text-xs uppercase tracking-wider">{label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5 truncate">{desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Material LUT Selection */}
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">
                  3D LUT Grading (Materiál):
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
                      className={`p-2.5 sm:p-3 text-left border rounded-sm transition-colors touch-manipulation ${
                        material === m.id
                          ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)] font-semibold shadow-sm'
                          : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="text-[11px] sm:text-xs uppercase tracking-wider">{m.label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5 truncate">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Duration */}
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">
                  Cílová délka Reelu:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {/* sec = délka příběhu; hotový reel má navíc úvodní záběr a kartu (~5 s) */}
                  {[
                    { sec: 25, label: '30s', desc: 'Krátký' },
                    { sec: 35, label: '40s', desc: 'Střední' },
                    { sec: DEFAULT_REEL_SECONDS, label: '60s', desc: 'Doporučeno' },
                    { sec: 75, label: '80s', desc: 'Celý servis' }
                  ].map((d) => (
                    <button
                      key={d.sec}
                      type="button"
                      onClick={() => setTargetSeconds(d.sec)}
                      className={`p-2.5 sm:p-3 text-left border rounded-sm transition-colors touch-manipulation ${
                        targetSeconds === d.sec
                          ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)] font-semibold shadow-sm'
                          : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="text-[11px] sm:text-xs uppercase tracking-wider">{d.label}</div>
                      <div className="text-[9px] text-[var(--text-faint)] mt-0.5 truncate">{d.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Super Hook Selection */}
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-medium">
                  Úvodní záběr (hook) — náhledy všech 3 jsou v IG Návrzích:
                </label>
                <select
                  value={selectedHookIndex}
                  onChange={(e) => setSelectedHookIndex(Number(e.target.value))}
                  className="w-full h-8 sm:h-9 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[var(--text-main)] px-3 text-xs tracking-wide rounded-sm focus:outline-none focus:border-blue-500 transition-colors"
                >
                  <option value={0}>Hook #1 — nejlepší podle analýzy</option>
                  <option value={1}>Hook #2</option>
                  <option value={2}>Hook #3</option>
                </select>
              </div>

              {/* Audio & Master Specs Box */}
              <div className="p-3.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm space-y-2 text-[10px] font-mono text-[var(--text-muted)]">
                <div className="flex items-center justify-between">
                  <span>HLASITOST:</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{template === 'asmr' ? '−16' : '−14'} LUFS (Instagram)</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>TEXTY:</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">hook + popisky v bezpečné zóně</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>KONTROLA PO STŘIHU:</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">synchron, hlasitost, černé snímky</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>FORMÁT VÝSTUPU:</span>
                  <span className="text-[var(--text-main)] font-semibold">1080x1920 (9:16) 30 FPS</span>
                </div>
              </div>

              {/* Render Button */}
              <button
                type="button"
                onClick={handleRenderReel}
                disabled={isRendering || !selectedOrder || (recordings.length > 0 && cutRecordingIds.length === 0)}
                className="w-full h-10 sm:h-11 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-[10px] sm:text-[11px] tracking-[0.15em] uppercase rounded-sm shadow-sm transition-transform active:scale-95 flex items-center justify-center gap-2.5 touch-manipulation"
              >
                {isRendering ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Zpracovávám Reel...</span>
                  </>
                ) : (
                  <>
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Sestříhat a vyrenderovat Reel</span>
                  </>
                )}
              </button>

              {renderProgress && (
                <div className="text-[11px] font-mono text-blue-500 dark:text-blue-400 animate-pulse text-center">
                  {renderProgress}
                </div>
              )}

              {renderError && (
                <div className="p-3 bg-red-500/10 border border-red-500/40 text-red-500 dark:text-red-400 text-xs rounded-sm">
                  {renderError}
                </div>
              )}
            </div>
          </div>

          {/* Video Preview Column */}
          <div className="lg:col-span-7 space-y-4 sm:space-y-6">
            <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 sm:p-6 rounded-sm shadow-sm flex flex-col items-center justify-center min-h-[360px] sm:min-h-[440px]">
              {renderResult?.videoUrl || selectedOrder?.lastRender ? (
                <div className="w-full max-w-[280px] sm:max-w-[320px] flex flex-col items-center space-y-3 sm:space-y-4">
                  <div className="w-full aspect-[9/16] bg-black rounded-sm overflow-hidden border border-[var(--border-color)] shadow-xl relative">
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

                  <div className="w-full flex items-center justify-between gap-2 pt-1">
                    <a
                      href={
                        renderResult?.videoUrl ||
                        `/api/media/video?path=${encodeURIComponent(selectedOrder?.lastRender || '')}`
                      }
                      download={`reel_${selectedOrder?.slug || 'master'}.mp4`}
                      className="flex-1 h-8 sm:h-9 bg-[var(--bg-main)] border border-[var(--border-color)] hover:border-blue-500 text-[var(--text-main)] text-[10px] sm:text-[11px] uppercase tracking-wider rounded-sm text-center flex items-center justify-center gap-2 transition-colors touch-manipulation"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Stáhnout MP4</span>
                    </a>

                    <a
                      href="/media"
                      className="flex-1 h-8 sm:h-9 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] uppercase tracking-wider rounded-sm text-center font-medium flex items-center justify-center gap-1.5 transition-colors touch-manipulation"
                    >
                      <span>IG Návrhy</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 sm:py-16 px-4">
                  <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border border-[var(--border-color)] bg-[var(--bg-main)] flex items-center justify-center text-[var(--text-faint)] mx-auto mb-4">
                    <Film className="w-6 h-6 sm:w-7 sm:h-7" />
                  </div>
                  <h4 className="text-xs uppercase tracking-[0.18em] text-[var(--text-main)] font-semibold mb-1">
                    Náhled vyrenderovaného Reelu
                  </h4>
                  <p className="text-[11px] text-[var(--text-muted)] max-w-sm mx-auto">
                    Po kliknutí na „Sestříhat a vyrenderovat Reel“ se zde zobrazí vertikální 9:16 video připravené pro Instagram.
                  </p>
                </div>
              )}
            </div>

            {/* Render Details Card */}
            {renderResult?.cutter && (
              <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-4 sm:p-5 rounded-sm shadow-sm space-y-3 font-mono text-xs">
                <div className="text-[10px] uppercase tracking-widest text-emerald-600 dark:text-emerald-400 font-sans font-semibold">
                  Výsledek renderování
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 text-[11px]">
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Délka</div>
                    <div className="text-xs sm:text-sm font-semibold text-[var(--text-main)]">{renderResult.cutter.duration_sec}s</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Počet střihů</div>
                    <div className="text-xs sm:text-sm font-semibold text-[var(--text-main)]">{renderResult.cutter.cuts_count}</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Doba renderu</div>
                    <div className="text-xs sm:text-sm font-semibold text-[var(--text-main)]">{renderResult.cutter.render_time_sec}s</div>
                  </div>
                  <div className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">3D LUT</div>
                    <div className="text-xs sm:text-sm font-semibold text-amber-500 capitalize">{renderResult.cutter.material}</div>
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
