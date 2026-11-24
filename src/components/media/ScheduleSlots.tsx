'use client';

import { useEffect, useState } from 'react';
import { Settings2 } from 'lucide-react';

type Busy = Record<string, { id: number; typ: string; at: string }[]>;
type Analysis = { computed_at: string; posts: number; summary: string; error?: string };
type Queue = { slots: { days: number[]; time: string }; next: string[]; busy: Busy; auto: boolean; analysis: Analysis | null };

const DAY_SHORT = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // pondělí první

/** datetime-local hodnota v místním čase. */
export function toLocalInput(d: Date): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

async function fetchQueue(assetId: number): Promise<Queue> {
  const res = await fetch(`/api/social/queue?assetId=${assetId}`, { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Frontu se nepodařilo načíst');
  return data;
}

function slotLabel(d: Date) {
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const day = same(d, today) ? 'Dnes' : same(d, tomorrow) ? 'Zítra'
    : `${DAY_SHORT[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`;
  return `${day} ${d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}`;
}

function describeSlots(s: Queue['slots']) {
  return `${WEEK.filter(d => s.days.includes(d)).map(d => DAY_SHORT[d].toLowerCase()).join(' / ')} v ${s.time}`;
}

/**
 * Fronta příspěvků v okně plánování: nejbližší volné sloty (max. 1 příspěvek denně), úprava slotů
 * a varování, když vybraný den už něco jde ven. Při otevření předvyplní nejbližší volný slot.
 */
export function ScheduleSlots({ assetId, value, onPick }: { assetId: number; value: string; onPick: (v: string) => void }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftDays, setDraftDays] = useState<number[]>([]);
  const [draftTime, setDraftTime] = useState('19:00');
  const [saving, setSaving] = useState(false);

  const apply = (data: Queue, prefill: boolean) => {
    setQueue(data);
    setError(null);
    if (prefill && data.next[0]) onPick(toLocalInput(new Date(data.next[0])));
  };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Frontu se nepodařilo načíst');

  useEffect(() => {
    let alive = true;
    fetchQueue(assetId)
      .then(d => { if (alive) apply(d, true); })
      .catch(e => { if (alive) fail(e); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId]);

  /** Uloží změnu slotů (ruční dny/čas, zapnutí/vypnutí automatu, přepočet) a načte frontu znovu. */
  const send = async (method: 'PUT' | 'POST', body?: object, closeEditor = false) => {
    setSaving(true);
    try {
      const res = await fetch('/api/social/queue', {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sloty se nepodařilo uložit');
      if (closeEditor) setEditing(false);
      const fresh = await fetchQueue(assetId);
      apply(fresh, true);
      setDraftDays(fresh.slots.days); setDraftTime(fresh.slots.time);
      if (data.analysis?.error) setError(data.analysis.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sloty se nepodařilo uložit');
    } finally {
      setSaving(false);
    }
  };

  const dayOfValue = value.slice(0, 10);
  const clash = queue?.busy[dayOfValue] ?? [];

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold truncate">
          Volné sloty{queue ? ` · ${describeSlots(queue.slots)}${queue.auto ? ' · auto' : ''}` : ''}
        </label>
        {queue && (
          <button
            type="button"
            onClick={() => { setDraftDays(queue.slots.days); setDraftTime(queue.slots.time); setEditing(v => !v); }}
            className="flex items-center gap-1 text-[8.5px] uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-main)] touch-manipulation flex-shrink-0"
            title="Upravit dny a čas slotů"
          >
            <Settings2 className="w-3 h-3" /> Sloty
          </button>
        )}
      </div>

      {editing && queue ? (
        <div className="p-1.5 border border-[var(--border-color)] bg-[var(--bg-main)] space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => send('PUT', { auto: !queue.auto })}
              disabled={saving}
              className={`flex-1 min-w-0 h-6 px-1.5 text-[9px] font-semibold border text-left truncate touch-manipulation disabled:opacity-50 ${queue.auto ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-500' : 'border-[var(--border-color)] text-[var(--text-muted)]'}`}
              title="Hub jednou týdně přepočítá nejlepší dny a čas z dosahu vašich příspěvků"
            >
              {queue.auto ? '✓ Automaticky podle statistik' : 'Nastavovat podle statistik'}
            </button>
            <button
              type="button"
              onClick={() => send('POST')}
              disabled={saving}
              className="h-6 px-2 text-[9px] uppercase tracking-wider border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] disabled:opacity-50 touch-manipulation flex-shrink-0"
            >
              {saving ? '…' : 'Přepočítat'}
            </button>
          </div>
          {queue.analysis && !queue.analysis.error && (
            <p className="text-[8.5px] text-[var(--text-muted)] leading-snug">
              {queue.analysis.summary}{' '}
              <span className="text-[var(--text-faint)]">({new Date(queue.analysis.computed_at).toLocaleDateString('cs-CZ')})</span>
            </p>
          )}
          {queue.auto && <p className="text-[8.5px] text-[var(--text-faint)] leading-snug">Ruční uložení dnů a času automat vypne.</p>}
          <div className="grid grid-cols-7 gap-0.5">
            {WEEK.map(d => {
              const on = draftDays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDraftDays(on ? draftDays.filter(x => x !== d) : [...draftDays, d])}
                  className={`h-6 text-[9.5px] font-semibold border touch-manipulation ${on ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-500' : 'border-[var(--border-color)] text-[var(--text-faint)]'}`}
                >
                  {DAY_SHORT[d]}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="time"
              aria-label="Čas" value={draftTime}
              onChange={e => setDraftTime(e.target.value)}
              className="flex-1 min-w-0 px-1.5 h-6 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[10px] text-[var(--text-main)] font-mono focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={() => send('PUT', { days: draftDays, time: draftTime }, true)}
              disabled={saving || !draftDays.length || !/^\d{2}:\d{2}$/.test(draftTime)}
              className="h-6 px-2 text-[9px] uppercase tracking-wider bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 touch-manipulation"
            >
              {saving ? 'Ukládám…' : 'Uložit'}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          {!queue && !error && <p className="col-span-2 text-[9px] text-[var(--text-faint)]">Načítám frontu…</p>}
          {queue && !queue.next.length && (
            <p className="col-span-2 text-[9px] text-[var(--text-faint)]">Žádný volný slot v příštích 4 měsících — zvolte čas ručně.</p>
          )}
          {queue?.next.map((iso, i) => {
            const d = new Date(iso);
            const v = toLocalInput(d);
            return (
              <button
                key={iso}
                type="button"
                onClick={() => onPick(v)}
                className={`px-2 py-1 border text-left transition-colors touch-manipulation flex flex-col justify-center h-9 ${v === value ? 'border-emerald-500/60 bg-emerald-500/10' : 'bg-[var(--bg-main)] border-[var(--border-color)] hover:border-blue-500/50 hover:bg-blue-600/10'}`}
              >
                <span className="font-semibold block text-[10px] text-[var(--text-main)] leading-none">{slotLabel(d)}</span>
                <span className="text-[7.5px] text-[var(--text-faint)] uppercase font-mono mt-0.5">{i === 0 ? 'Nejbližší volný' : 'Volný den'}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && <p className="text-[9px] text-red-500 leading-tight">{error}</p>}
      {clash.length > 0 && (
        <p className="text-[9px] text-amber-500 leading-tight">
          Ten den už jde ven {clash.map(c => `${c.typ === 'REEL' ? 'reel' : 'post'} #${c.id} (${new Date(c.at).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })})`).join(', ')}.
          Dva příspěvky v jeden den si navzájem berou dosah — radši zvolte volný slot.
        </p>
      )}
    </div>
  );
}
