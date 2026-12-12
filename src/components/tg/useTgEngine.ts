'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { tgBus } from './bus';
import { tgApi, TgApiError, type TgBeat, type TgHistoryPoint, type TgScope, type TgState, type TgStatus } from './types';

export type Conn = 'connecting' | 'open' | 'offline';
export type Offline = { error: string; hint?: string } | null;

const parse = <T,>(e: MessageEvent): T | null => { try { return JSON.parse(e.data as string) as T; } catch { return null; } };

/**
 * Jedno spojení na /api/tg/engine/stream (SSE) s opakovaným připojením (1 → 30 s).
 * `state` jde do Reactu nejvýš 10× za sekundu; údery / osciloskop / historie jen do tgBus.
 */
export function useTgEngine() {
  const [conn, setConn] = useState<Conn>('connecting');
  const [offline, setOffline] = useState<Offline>(null);
  const [state, setState] = useState<TgState | null>(null);
  const [status, setStatusRaw] = useState<TgStatus | null>(null);
  const pending = useRef<TgState | null>(null);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Nový stav jádra (z odpovědi API) přepíše i „poslouchá" v posledním `state` — po Stop už nemusí žádný přijít. */
  const setStatus = useCallback((s: TgStatus) => {
    tgBus.rateCal = Number.isFinite(s.settings?.rateCal) ? s.settings.rateCal : 0;
    setStatusRaw(s);
    setState(st => (st && st.listening !== s.listening ? { ...st, listening: s.listening } : st));
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await tgApi<TgStatus>('status');
      setStatus(s); setOffline(null);
      return s;
    } catch (e) {
      if (e instanceof TgApiError && (e.status === 503 || e.status === 504 || e.status === 0)) setOffline({ error: e.message, hint: e.hint });
      return null;
    }
  }, [setStatus]);

  useEffect(() => {
    tgBus.reset();
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let closed = false;

    const flush = () => {
      flushTimer.current = null;
      if (pending.current) { setState(pending.current); pending.current = null; }
    };
    const onState = (e: MessageEvent) => {
      const s = parse<TgState>(e);
      if (!s) return;
      // Čas jádra (vzorky od startu poslechu) couvl → nový start / reset: stará stopa, osciloskop i graf neplatí.
      if (Number.isFinite(s.t) && s.t < tgBus.t - 0.5) tgBus.reset();
      tgBus.bph = s.bph; tgBus.rate = s.rate; tgBus.beatError = s.beatError; tgBus.t = s.t;
      for (const fn of tgBus.stateListeners) fn(s);
      pending.current = s;
      if (!flushTimer.current) flushTimer.current = setTimeout(flush, 100);
    };
    const onBeats = (e: MessageEvent) => {
      const d = parse<{ beats: TgBeat[] }>(e);
      if (!d?.beats?.length) return;
      for (const b of d.beats) if (Number.isFinite(b.t) && Number.isFinite(b.k)) tgBus.beats.push(b.k, b.t, !!b.tic, b.ok !== false);
      tgBus.beatsVer++;
    };
    const onScope = (e: MessageEvent) => {
      const d = parse<TgScope>(e);
      if (!d) return;
      tgBus.scope = d; tgBus.scopeVer++;
    };
    const onHistory = (e: MessageEvent) => {
      const d = parse<TgHistoryPoint>(e);
      if (d && Number.isFinite(d.t)) tgBus.addHistory(d);
    };
    const onRelock = () => { tgBus.beats.clear(); tgBus.beatsVer++; };

    const connect = () => {
      if (closed) return;
      setConn(c => (c === 'open' ? 'connecting' : c));
      es = new EventSource('/api/tg/engine/stream');
      // Jádro novému odběrateli přehraje celou historii → stará kopie by se zdvojila.
      es.addEventListener('open', () => { attempt = 0; tgBus.clearHistory(); setConn('open'); setOffline(null); });
      es.addEventListener('state', onState as EventListener);
      es.addEventListener('beats', onBeats as EventListener);
      es.addEventListener('scope', onScope as EventListener);
      es.addEventListener('history', onHistory as EventListener);
      es.addEventListener('relock', onRelock);
      es.addEventListener('error', () => {
        es?.close(); es = null;
        if (closed) return;
        setConn('offline');
        // Zjisti proč (jádro neběží / klíč chybí) a zkus to znovu s rostoucí pauzou.
        void refreshStatus();
        const delay = Math.min(30_000, 1000 * 2 ** attempt++);
        retry = setTimeout(connect, delay);
      });
    };
    // Spojení a stav (zařízení, BPH, okno …) hned po připojení stránky — mimo tělo efektu.
    const first = setTimeout(() => { connect(); void refreshStatus(); }, 0);

    return () => {
      closed = true;
      clearTimeout(first);
      es?.close();
      if (retry) clearTimeout(retry);
      if (flushTimer.current) clearTimeout(flushTimer.current);
    };
  }, [refreshStatus]);

  return { conn, offline, state, status, setStatus, refreshStatus };
}
