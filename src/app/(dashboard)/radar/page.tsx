'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Radar, Search, RefreshCw, Loader2, ExternalLink, Gavel, ShoppingCart, ChevronDown, SlidersHorizontal, AlertTriangle, Star, X, Check,
} from 'lucide-react';
import type { RadarItem } from '@/lib/radar/list';

// ── Typy z API ──────────────────────────────────────────────────────────

type Zdroj = { zdroj: 'AUKRO' | 'EBAY'; dostupne: boolean | null; chyba: string | null; posledni_beh: string | null; posledni_pruchod: string | null; pruchod_nalezeno: number | null };
type Status = {
  busy: boolean;
  config: { limitCzk: number; brands: string[] };
  predpoklady: { servis: number; poplatkyPct: number; cilZisk: number; rezervaPct: number; limitCzk: number };
  zdroje: Zdroj[];
  verdikty: Record<string, number>;
  presnost: { aukce: number; medianChybaPct: number | null };
  pocty: { aktivni: number; kandidati: number; prodano: number; srovnani: number; prodano_funkcni: number; prodano_nefunkcni: number; ceka_na_vysledek: number };
};
type ListResult = { items: RadarItem[]; total: number; page: number; pageSize: number; verdikty: Record<string, number>; znacky: { znacka: string; pocet: number }[] };

type View = 'kandidati' | 'prodane';
type Filters = { verdikt: string; zdroj: string; format: string; stav: string; znacka: string; q: string; sort: string };
const DEFAULT_FILTERS: Filters = { verdikt: 'doporucene', zdroj: '', format: '', stav: '', znacka: '', q: '', sort: 'zisk' };

// ── Formátování ─────────────────────────────────────────────────────────

const kc = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} Kč`);
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '—');
const brandName = (b: string) => (b === 'glashutte' ? 'Glashütte' : b.charAt(0).toUpperCase() + b.slice(1));

/** „končí za 2 d 4 h" / „za 35 min" / „skončila". */
function endsIn(iso: string | null, now: number): { text: string; soon: boolean } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { text: 'skončila', soon: false };
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  const text = d >= 1 ? `${d} d ${h % 24} h` : h >= 1 ? `${h} h ${min % 60} min` : `${min} min`;
  return { text: `končí za ${text}`, soon: ms < 6 * 3600_000 };
}

const VERDIKT: Record<string, { label: string; cls: string; dot: string }> = {
  VYHODNE: { label: 'Výhodné', cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10', dot: 'bg-emerald-500' },
  NA_HRANE: { label: 'Na hraně', cls: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10', dot: 'bg-amber-500' },
  NEVYHODNE: { label: 'Nevýhodné', cls: 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/5', dot: 'bg-red-500' },
  NAD_LIMIT: { label: 'Nad limit', cls: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/5', dot: 'bg-violet-500' },
  MALO_DAT: { label: 'Málo dat', cls: 'text-[var(--text-muted)] border-[var(--border-strong)]', dot: 'bg-gray-400' },
  MIMO: { label: 'Mimo', cls: 'text-[var(--text-faint)] border-[var(--border-color)]', dot: 'bg-gray-500' },
};
const VERDIKT_TABS: { key: string; label: string; sum?: string[] }[] = [
  { key: 'doporucene', label: 'Doporučené', sum: ['VYHODNE', 'NA_HRANE'] },
  { key: 'VYHODNE', label: 'Výhodné' },
  { key: 'NA_HRANE', label: 'Na hraně' },
  { key: 'NEVYHODNE', label: 'Nevýhodné' },
  { key: 'NAD_LIMIT', label: 'Nad limit' },
  { key: 'MALO_DAT', label: 'Málo dat' },
  { key: 'MIMO', label: 'Mimo' },
  { key: 'vse', label: 'Vše' },
];
const SORTS = [
  { key: 'zisk', label: 'Nejvyšší zisk' },
  { key: 'konec', label: 'Končí nejdřív' },
  { key: 'cena', label: 'Nejlevnější' },
  { key: 'nove', label: 'Nejnovější' },
  { key: 'jistota', label: 'Nejjistější odhad' },
];

// ── Styly (stejné jako Profit AI) ───────────────────────────────────────

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)]';
const chip = (on: boolean) => `h-7 px-2.5 inline-flex items-center gap-1.5 text-[9.5px] uppercase tracking-widest font-semibold border rounded-sm whitespace-nowrap transition-colors touch-manipulation ${
  on ? 'border-blue-500/50 bg-blue-600/10 text-blue-500 dark:text-blue-400' : 'border-[var(--border-strong)] text-[var(--text-faint)] hover:text-[var(--text-main)]'}`;
const select = 'h-7 px-2 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[10.5px] rounded-sm text-[var(--text-main)] focus:outline-none focus:border-blue-500';
const btn = 'h-8 px-3 border border-[var(--border-strong)] text-[10px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 inline-flex items-center gap-2 disabled:opacity-50 rounded-sm touch-manipulation';

// ── Stránka ─────────────────────────────────────────────────────────────

export default function RadarPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState('');
  const [view, setView] = useState<View>('kandidati');
  const [f, setF] = useState<Filters>(DEFAULT_FILTERS);
  const [qInput, setQInput] = useState('');
  const [list, setList] = useState<ListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [running, setRunning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const reqId = useRef(0);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/radar', { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Stav radaru se nenačetl');
      setStatus(d); setStatusError('');
      return d as Status;
    } catch (e) { setStatusError(e instanceof Error ? e.message : 'Stav radaru se nenačetl'); return null; }
  }, []);
  useEffect(() => { const t = setTimeout(loadStatus, 0); return () => clearTimeout(t); }, [loadStatus]);

  // Text hledání s prodlevou, ostatní filtry hned.
  useEffect(() => { const t = setTimeout(() => setF(p => (p.q === qInput.trim() ? p : { ...p, q: qInput.trim() })), 300); return () => clearTimeout(t); }, [qInput]);

  const load = useCallback(async (page: number) => {
    const id = ++reqId.current; // opožděná odpověď nesmí přepsat novější výpis
    setLoading(true); setListError('');
    const p = new URLSearchParams({ view, page: String(page) });
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    try {
      const r = await fetch(`/api/radar/nabidky?${p}`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Nabídky se nenačetly');
      if (id !== reqId.current) return;
      setList(prev => (page > 0 && prev ? { ...d, items: [...prev.items, ...d.items] } : d));
    } catch (e) { if (id === reqId.current) setListError(e instanceof Error ? e.message : 'Nabídky se nenačetly'); }
    finally { if (id === reqId.current) setLoading(false); }
  }, [view, f]);
  useEffect(() => { const t = setTimeout(() => load(0), 0); return () => clearTimeout(t); }, [load]);

  const runNow = async () => {
    setRunning(true);
    try {
      await fetch('/api/radar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'run' }) });
      // Sběr běží na pozadí (minuty) — stav se obnoví po chvíli, výpis až skončí.
      for (let i = 0; i < 60; i++) {
        await new Promise(res => setTimeout(res, 5000));
        const s = await loadStatus();
        if (s && !s.busy) break;
      }
      await load(0);
    } finally { setRunning(false); }
  };

  const set = (patch: Partial<Filters>) => setF(p => ({ ...p, ...patch }));
  const switchView = (v: View) => { setView(v); setList(null); setF(p => ({ ...p, stav: '' })); };

  const tabCount = (t: (typeof VERDIKT_TABS)[number]) => {
    const v = list?.verdikty ?? {};
    if (t.key === 'vse') return Object.values(v).reduce((a, b) => a + b, 0);
    return (t.sum ?? [t.key]).reduce((a, k) => a + (v[k] ?? 0), 0);
  };
  const brands = useMemo(() => {
    const pref = status?.config.brands ?? [];
    const rest = (list?.znacky ?? []).map(z => z.znacka).filter(z => !pref.includes(z));
    return [...pref, ...rest];
  }, [status, list]);
  const notValued = status && Object.keys(status.verdikty).length > 0 && Object.keys(status.verdikty).every(k => k === 'NEOCENENO');
  const sourcesDown = status?.zdroje.filter(z => z.dostupne === false) ?? [];
  const filtered = f.zdroj || f.format || f.znacka || f.q || f.stav;

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-5 short:space-y-3 pb-16">
      {/* HLAVIČKA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4 short:pb-2.5">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <Radar className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" /> Watch Radar
          </h1>
          <SourceLine status={status} />
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button type="button" onClick={() => setSettingsOpen(o => !o)} className={btn} aria-expanded={settingsOpen}>
            <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" /> Nastavení
          </button>
          <button type="button" onClick={runNow} disabled={running || status?.busy} className={btn} title="Projde Aukro a eBay hned (jinak každých 6 h)">
            {running || status?.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 text-blue-400" />}
            {running || status?.busy ? 'Sbírám…' : 'Obnovit'}
          </button>
        </div>
      </div>

      {statusError && <p className="text-xs text-red-400">{statusError}</p>}
      {sourcesDown.map(z => (
        <div key={z.zdroj} className="flex items-start gap-2 text-[11px] text-amber-600 dark:text-amber-400 border border-amber-500/30 bg-amber-500/5 px-3 py-2 rounded-sm">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span><b>{z.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} nedostupné</b> — zobrazuji poslední stažená data. {z.chyba && <span className="text-[var(--text-faint)]">({z.chyba})</span>}</span>
        </div>
      ))}

      {settingsOpen && status && <SettingsPanel status={status} onSaved={s => { setStatus(s); setTimeout(() => load(0), 4000); }} onClose={() => setSettingsOpen(false)} />}

      {/* POHLED + FILTRY */}
      <section className={card}>
        <div className="flex border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
          {([['kandidati', 'Ke koupi', status?.pocty.kandidati], ['prodane', 'Prodané (srovnání)', status?.pocty.srovnani]] as const).map(([v, label, n]) => (
            <button key={v} type="button" onClick={() => switchView(v)} aria-pressed={view === v}
              className={`flex-1 sm:flex-none px-4 sm:px-5 h-10 short:h-9 text-[10px] uppercase tracking-[0.18em] font-semibold border-b-2 -mb-px touch-manipulation ${
                view === v ? 'border-blue-500 text-[var(--text-main)]' : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
              {label}{n != null && <span className="ml-1.5 font-mono text-[var(--text-faint)]">{n.toLocaleString('cs-CZ')}</span>}
            </button>
          ))}
        </div>

        <div className="p-3 sm:p-4 short:p-2.5 space-y-2.5">
          {view === 'kandidati' && (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1" role="group" aria-label="Verdikt">
              {VERDIKT_TABS.map(t => (
                <button key={t.key} type="button" onClick={() => set({ verdikt: t.key })} aria-pressed={f.verdikt === t.key} className={chip(f.verdikt === t.key)}>
                  {VERDIKT[t.key] && <span className={`w-1.5 h-1.5 rounded-full ${VERDIKT[t.key].dot}`} />}
                  {t.label}{list && <span className="font-mono opacity-70">{tabCount(t)}</span>}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented value={f.zdroj} onChange={v => set({ zdroj: v })} options={[['', 'Vše'], ['AUKRO', 'Aukro'], ['EBAY', 'eBay']]} label="Zdroj" />
            <Segmented value={f.format} onChange={v => set({ format: v })} options={[['', 'Vše'], ['AUKCE', 'Aukce'], ['KUP_TED', 'Kup teď']]} label="Formát" />
            {view === 'prodane' && (
              <Segmented value={f.stav} onChange={v => set({ stav: v })} options={[['', 'Vše'], ['funkcni', 'Funkční'], ['nefunkcni', 'Nefunkční']]} label="Stav" />
            )}
            <select value={f.znacka} onChange={e => set({ znacka: e.target.value })} aria-label="Značka" className={select}>
              <option value="">Všechny značky</option>
              {brands.map(b => {
                const n = list?.znacky.find(z => z.znacka === b)?.pocet;
                return <option key={b} value={b}>{status?.config.brands.includes(b) ? '★ ' : ''}{brandName(b)}{n != null ? ` (${n})` : ''}</option>;
              })}
            </select>
            {view === 'kandidati' && (
              <select value={f.sort} onChange={e => set({ sort: e.target.value })} aria-label="Řazení" className={select}>
                {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            )}
            <div className="relative flex-1 min-w-[10rem]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input type="search" value={qInput} onChange={e => setQInput(e.target.value)} placeholder="Hledat v názvu (Sport, 7009, Hulk…)" aria-label="Hledat v názvu"
                className="w-full pl-8 pr-3 h-7 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11px] rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder:text-[var(--text-faint)]" />
            </div>
            {filtered && (
              <button type="button" onClick={() => { setQInput(''); setF(p => ({ ...DEFAULT_FILTERS, verdikt: p.verdikt, sort: p.sort })); }} className={chip(false)}>
                <X className="w-3 h-3" /> Zrušit filtry
              </button>
            )}
          </div>
        </div>
      </section>

      {/* VÝPIS */}
      {notValued && view === 'kandidati' && (
        <p className="text-[11px] text-[var(--text-faint)] border border-[var(--border-color)] px-3 py-2">
          Radar nabídky ještě neocenil — ocenění proběhne při nejbližším běhu (do 10 minut od spuštění Hubu).
        </p>
      )}
      {listError && <p className="text-xs text-red-400">{listError}</p>}
      {!list && loading && <p className="text-[11px] text-[var(--text-faint)] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Načítám…</p>}
      {list && list.items.length === 0 && !loading && (
        <p className="text-[11px] text-[var(--text-faint)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">
          {view === 'kandidati'
            ? f.verdikt === 'doporucene' || f.verdikt === 'VYHODNE'
              ? 'Teď tu nic výhodného není. Radar hlídá dál — zkus „Vše" nebo jinou značku.'
              : 'Žádná nabídka neodpovídá filtrům.'
            : 'Zatím žádné prodané kusy — radar je sbírá z aukcí, které skončí.'}
        </p>
      )}
      {list && list.items.length > 0 && (
        <>
          <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)]">
            {list.total.toLocaleString('cs-CZ')} {view === 'kandidati' ? 'nabídek' : 'prodaných kusů'}
            {status && view === 'kandidati' && <> · limit {kc(status.config.limitCzk)} až k tobě</>}
          </p>
          <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 items-start gap-3 short:gap-2.5 ${loading ? 'opacity-60' : ''}`}>
            {list.items.map(it => (view === 'kandidati'
              ? <CandidateCard key={it.id} it={it} now={now} assume={status?.predpoklady ?? null} />
              : <SoldCard key={it.id} it={it} />))}
          </div>
          {list.items.length < list.total && (
            <div className="flex justify-center">
              <button type="button" onClick={() => load(list.page + 1)} disabled={loading} className={btn}>
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />} Načíst další ({list.total - list.items.length})
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Části ───────────────────────────────────────────────────────────────

function SourceLine({ status }: { status: Status | null }) {
  if (!status) return <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] mt-1">Načítám stav…</p>;
  return (
    <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
      {status.zdroje.map(z => (
        <span key={z.zdroj} className="inline-flex items-center gap-1.5" title={z.chyba ?? undefined}>
          <span className={`w-1.5 h-1.5 rounded-full ${z.dostupne === false ? 'bg-amber-500' : z.dostupne ? 'bg-emerald-500' : 'bg-gray-400'}`} />
          {z.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} {z.posledni_pruchod ? time(z.posledni_pruchod) : '—'}
        </span>
      ))}
      {status.presnost.medianChybaPct != null && (
        <span title="Medián odchylky odhadu konečné ceny aukce od skutečnosti">přesnost aukcí ±{status.presnost.medianChybaPct} % ({status.presnost.aukce})</span>
      )}
    </p>
  );
}

function Segmented({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: [string, string][]; label: string }) {
  return (
    <div className="inline-flex border border-[var(--border-strong)] rounded-sm overflow-hidden" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v || 'all'} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={`h-7 px-2.5 text-[9.5px] uppercase tracking-widest font-semibold touch-manipulation ${value === v ? 'bg-blue-600/10 text-blue-500 dark:text-blue-400' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function SourceBadge({ zdroj }: { zdroj: string }) {
  return (
    <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-sm border ${
      zdroj === 'AUKRO' ? 'text-orange-600 dark:text-orange-400 border-orange-500/40' : 'text-sky-600 dark:text-sky-400 border-sky-500/40'}`}>
      {zdroj === 'AUKRO' ? 'Aukro' : 'eBay'}
    </span>
  );
}

function FormatBadge({ it, now }: { it: RadarItem; now: number }) {
  const auction = it.format !== 'KUP_TED';
  const end = auction ? endsIn(it.konec, now) : null;
  return (
    <span className="inline-flex items-center gap-1 text-[9.5px] text-[var(--text-muted)]">
      {auction ? <Gavel className="w-3 h-3" /> : <ShoppingCart className="w-3 h-3" />}
      <span className="uppercase tracking-widest font-semibold">{auction ? (it.format === 'AUKCE_KUP_TED' ? 'Aukce + Kup teď' : 'Aukce') : 'Kup teď'}</span>
      {end && <span className={end.soon ? 'text-red-500 dark:text-red-400 font-semibold' : ''}>· {end.text}</span>}
      {auction && it.prihazujici != null && <span>· {it.prihazujici} {it.prihazujici === 1 ? 'přihazující' : 'přihazujících'}</span>}
    </span>
  );
}

function Photo({ it }: { it: RadarItem }) {
  const [broken, setBroken] = useState(false);
  return (
    <a href={it.url} target="_blank" rel="noreferrer noopener" className="w-20 h-20 short:w-16 short:h-16 flex-shrink-0 bg-[var(--bg-main)] border border-[var(--border-color)] overflow-hidden" aria-label="Otevřít inzerát">
      {it.foto && !broken
        // Cizí CDN (Aukro / eBay): bez Referer, ať se nikam neposílá adresa Hubu.
        ? <img src={it.foto} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="w-full h-full object-cover" />
        : <span className="w-full h-full flex items-center justify-center text-[var(--text-faint)]"><Radar className="w-5 h-5" /></span>}
    </a>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'font-semibold text-[var(--text-main)] border-t border-[var(--border-color)] pt-1 mt-1' : muted ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}>
      <span>{label}</span><span className="font-mono">{value}</span>
    </div>
  );
}

function CandidateCard({ it, now, assume }: { it: RadarItem; now: number; assume: Status['predpoklady'] | null }) {
  const [open, setOpen] = useState(false);
  const o = it.odhad;
  const v = o ? VERDIKT[o.verdikt] ?? VERDIKT.MALO_DAT : null;
  const auction = it.format !== 'KUP_TED';
  const priceNow = auction ? it.cena_czk : (it.cena_kup_ted_czk ?? it.cena_czk);
  const orig = it.cena_puvodni != null ? ` (${it.cena_puvodni.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${it.mena === 'EUR' ? '€' : it.mena})` : '';

  return (
    <article className={`${card} flex flex-col`}>
      <div className="p-3 short:p-2.5 flex gap-3">
        <Photo it={it} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <SourceBadge zdroj={it.zdroj} />
            {it.nove && <span className="text-[8.5px] font-bold uppercase tracking-widest text-blue-500 dark:text-blue-400">nové</span>}
            {it.model && <span className="text-[10px] font-semibold text-[var(--text-main)] truncate">{it.model}</span>}
          </div>
          <a href={it.url} target="_blank" rel="noreferrer noopener" className="block text-[11.5px] leading-snug text-[var(--text-main)] hover:text-blue-400 line-clamp-2" title={it.nazev}>{it.nazev}</a>
          <FormatBadge it={it} now={now} />
          {it.chybi ? (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 flex items-start gap-1 leading-snug" title={it.chybi.jiste ? 'Prodejce to píše v popisu' : 'Ve výčtu klíčových slov — nemusí platit, ověř na fotkách'}>
              <AlertTriangle className="w-3 h-3 mt-px flex-shrink-0" />
              <span>{it.chybi.jiste ? 'Popis: ' : 'Popis (výčet slov): '}„{it.chybi.veta}“</span>
            </p>
          ) : !it.popisCten && (
            <p className="text-[9.5px] text-[var(--text-faint)]">popis nečten</p>
          )}
          <PhotoCheck f={it.fotoAi} />
        </div>
      </div>

      <div className="px-3 short:px-2.5 pb-3 short:pb-2.5 space-y-2 flex-1 flex flex-col">
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div>
            <p className="uppercase tracking-widest text-[var(--text-faint)]">{auction ? 'Příhoz teď' : 'Cena'}</p>
            <p className="font-mono text-[12px] text-[var(--text-main)]">{kc(priceNow)}<span className="text-[var(--text-faint)] text-[10px]">{orig}</span></p>
          </div>
          <div>
            <p className="uppercase tracking-widest text-[var(--text-faint)]">Prodej po opravě</p>
            <p className="font-mono text-[12px] text-[var(--text-main)]">
              {o?.prodej ? `${o.prodej.nizky.toLocaleString('cs-CZ')}–${o.prodej.vysoky.toLocaleString('cs-CZ')} Kč` : '—'}
            </p>
          </div>
        </div>

        {o && v && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 border rounded-sm ${v.cls}`}>{v.label}</span>
            {o.ziskNizky != null && (
              <span className="text-[11px] text-[var(--text-main)]">zisk <b className={`font-mono ${o.ziskNizky >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>{kc(o.ziskNizky)}</b>
                {o.ziskStredni != null && <span className="text-[var(--text-faint)]"> (střed {kc(o.ziskStredni)})</span>}</span>
            )}
            {auction && o.maxPrihoz != null && (o.maxPrihoz > priceNow
              ? <span className="text-[11px] text-[var(--text-main)]">max. příhoz <b className="font-mono">{kc(o.maxPrihoz)}</b></span>
              : <span className="text-[10.5px] text-[var(--text-faint)]" title="Max. příhoz = nejvyšší cena, při které ještě zbyde cílový zisk">cílový zisk {assume ? kc(assume.cilZisk) : ''} už nevyjde — nepřihazovat</span>)}
            {o.jistota > 0 && <Confidence value={o.jistota} />}
          </div>
        )}
        {o?.duvod && <p className="text-[10px] text-[var(--text-faint)] italic leading-snug">{o.duvod}</p>}

        <div className="mt-auto pt-1 flex items-center justify-between gap-2">
          {o?.prodej ? (
            <button type="button" onClick={() => setOpen(x => !x)} aria-expanded={open} className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)] inline-flex items-center gap-1 touch-manipulation">
              <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} /> Jak se to počítá
            </button>
          ) : <span />}
          <a href={it.url} target="_blank" rel="noreferrer noopener" className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-blue-400 inline-flex items-center gap-1">
            {it.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {open && o?.prodej && (
          <div className="text-[10.5px] space-y-0.5 border-t border-[var(--border-color)] pt-2">
            <Row label={auction ? (o.konecnaZnama ? 'Zboží (odhad konečné ceny)' : 'Zboží (zatím příhoz)') : 'Zboží'} value={kc(o.nakup.zbozi)} />
            {o.nakup.postovne != null && <Row label="Poštovné" value={kc(o.nakup.postovne)} />}
            {o.nakup.poplatek > 0 && <Row label="Aukro služby (odhad)" value={kc(o.nakup.poplatek)} />}
            {o.nakup.dph > 0 && <Row label="DPH při dovozu 21 %" value={kc(o.nakup.dph)} />}
            <Row label="Nákup až k tobě" value={kc(o.nakup.celkem)} strong />
            <div className="h-1.5" />
            <Row label="Prodej po opravě (opatrně)" value={kc(o.prodej.nizky)} />
            <Row label={assume ? `Servis ${kc(assume.servis)} + rezerva ${assume.rezervaPct} % + poplatky ${assume.poplatkyPct} %` : 'Servis, rezerva, poplatky'} value={`−${kc(o.naklady)}`} />
            <Row label="− nákup" value={`−${kc(o.nakup.celkem)}`} />
            <Row label="Zisk (opatrně)" value={o.ziskNizky != null ? kc(o.ziskNizky) : 'až podle konečné ceny'} strong />
            <p className="text-[var(--text-faint)] pt-1.5 leading-snug">Zdroj ceny: {o.prodej.zdroj}</p>
            {it.prodejce && (
              <p className="text-[var(--text-faint)] leading-snug">
                Prodejce: {it.prodejce}
                {it.prodejce_hodnoceni != null && ` · ${it.prodejce_hodnoceni.toLocaleString('cs-CZ')} hodnocení`}
                {it.prodejce_pozitivni != null && ` · ${(it.prodejce_pozitivni > 1 ? it.prodejce_pozitivni : it.prodejce_pozitivni * 100).toFixed(1)} % kladných`}
                {it.zeme && ` · ${it.zeme}`}
              </p>
            )}
            {o.kdy && <p className="text-[var(--text-faint)]">Oceněno {time(o.kdy)}</p>}
          </div>
        )}
      </div>
    </article>
  );
}

/** Výsledek kontroly fotek AI. Nikdy netvrdí „kompletní" — AI malou chybějící korunku na fotkách často nevidí. */
function PhotoCheck({ f }: { f: RadarItem['fotoAi'] }) {
  if (!f) return <p className="text-[9.5px] text-[var(--text-faint)]">fotky zatím nekontrolovány — úplnost ověř sám</p>;
  if (f.chyba) return <p className="text-[9.5px] text-[var(--text-faint)]" title={f.chyba}>fotky AI zkontrolovat nešlo — úplnost ověř sám</p>;
  if (f.chybi.length) return (
    <p className="text-[10px] text-amber-600 dark:text-amber-400 flex items-start gap-1 leading-snug" title={f.pozn ?? undefined}>
      <AlertTriangle className="w-3 h-3 mt-px flex-shrink-0" /><span>Fotky (AI): chybí {f.chybi.join(', ')} — ověř</span>
    </p>
  );
  return (
    <p className="text-[9.5px] text-[var(--text-faint)]" title="AI na fotkách nic chybějícího neviděla. Malou chybějící korunku ale často nepozná — zkontroluj okraj pouzdra u 3. hodiny.">
      fotky (AI): nic chybějícího neviděla · korunku ověř sám
    </p>
  );
}

function Confidence({ value }: { value: number }) {
  const tone = value >= 60 ? 'bg-emerald-500' : value >= 35 ? 'bg-amber-500' : 'bg-gray-400';
  return (
    <span className="inline-flex items-center gap-1.5 text-[9.5px] text-[var(--text-faint)]" title="Jistota odhadu: shoda modelu, množství a druh dat (vlastní prodeje > prodeje na Aukru > nabídky)">
      <span className="w-10 h-1 bg-[var(--border-strong)] rounded-full overflow-hidden"><span className={`block h-full ${tone}`} style={{ width: `${Math.min(100, value)}%` }} /></span>
      jistota {value} %
    </span>
  );
}

function SoldCard({ it }: { it: RadarItem }) {
  const working = it.stav_kod !== 'NEFUNKCNI';
  return (
    <article className={`${card} p-3 short:p-2.5 flex gap-3`}>
      <Photo it={it} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <SourceBadge zdroj={it.zdroj} />
          <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-sm border ${working ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40' : 'text-[var(--text-muted)] border-[var(--border-strong)]'}`}>
            {working ? 'Funkční' : 'Nefunkční'}
          </span>
          {it.model && <span className="text-[10px] font-semibold text-[var(--text-main)] truncate">{it.model}</span>}
        </div>
        <a href={it.url} target="_blank" rel="noreferrer noopener" className="block text-[11.5px] leading-snug text-[var(--text-main)] hover:text-blue-400 line-clamp-2" title={it.nazev}>{it.nazev}</a>
        <p className="text-[10.5px] text-[var(--text-muted)]">
          Prodáno za <b className="font-mono text-[var(--text-main)]">{kc(it.konecna_cena_czk)}</b> · {date(it.uzavreno_kdy)}
          {it.format !== 'KUP_TED' && it.prihazujici != null && <> · {it.prihazujici} přihazujících</>}
        </p>
      </div>
    </article>
  );
}

function SettingsPanel({ status, onSaved, onClose }: { status: Status; onSaved: (s: Status) => void; onClose: () => void }) {
  const [limit, setLimit] = useState(String(status.config.limitCzk));
  const [rezerva, setRezerva] = useState(String(status.predpoklady.rezervaPct));
  const [brands, setBrands] = useState(status.config.brands.join(', '));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const a = status.predpoklady;

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/radar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'config', limitCzk: Number(limit), rezervaPct: Number(rezerva),
          brands: brands.split(',').map(b => b.trim()).filter(Boolean),
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Uložení selhalo');
      onSaved(d);
      setMsg({ ok: true, text: 'Uloženo — ocenění se přepočítá během pár sekund.' });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Uložení selhalo' }); }
    finally { setBusy(false); }
  };

  const input = 'h-8 px-2.5 w-full bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] font-mono';
  const lbl = 'text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-1 block';
  return (
    <section className={card}>
      <div className="px-4 py-2.5 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between">
        <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2"><SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" /> Nastavení radaru</h2>
        <button type="button" onClick={onClose} aria-label="Zavřít nastavení" className="text-[var(--text-faint)] hover:text-[var(--text-main)]"><X className="w-4 h-4" /></button>
      </div>
      <div className="p-4 short:p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block">
          <span className={lbl}>Limit nákupu až k tobě (Kč)</span>
          <input type="number" inputMode="numeric" min={100} max={500000} step={100} value={limit} onChange={e => setLimit(e.target.value)} className={input} />
        </label>
        <label className="block">
          <span className={lbl}>Rezerva na nečekané (% z prodeje)</span>
          <input type="number" inputMode="numeric" min={0} max={60} value={rezerva} onChange={e => setRezerva(e.target.value)} className={input} />
        </label>
        <label className="block">
          <span className={lbl}><Star className="w-2.5 h-2.5 inline -mt-0.5" /> Sledované značky (čárkou)</span>
          <input type="text" value={brands} onChange={e => setBrands(e.target.value)} placeholder="seiko, prim" className={input} />
        </label>
        <p className="sm:col-span-3 text-[10.5px] text-[var(--text-faint)] leading-snug">
          Servis {kc(a.servis)}, poplatky z prodeje {a.poplatkyPct} % a cílový zisk {kc(a.cilZisk)} se berou z <Link href="/market" className="text-blue-500 dark:text-blue-400 hover:underline">Profit AI</Link>.
          Sledované značky určují, co se hledá na eBay a u kterých starožitností z Aukra radar čte popis.
        </p>
        <div className="sm:col-span-3 flex items-center gap-3 flex-wrap">
          <button type="button" onClick={save} disabled={busy} className={btn}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5 text-emerald-500" />} Uložit
          </button>
          {msg && <span className={`text-[11px] ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-400'}`}>{msg.text}</span>}
        </div>
      </div>
    </section>
  );
}
