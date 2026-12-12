'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Radar, Search, RefreshCw, Loader2, ExternalLink, Gavel, ShoppingCart, ChevronDown, SlidersHorizontal, AlertTriangle, Star, X, Check, PackageCheck,
  TrendingUp, Timer, Database, Sparkles, History, Layers, EyeOff, Info,
} from 'lucide-react';
import type { RadarItem } from '@/lib/radar/list';
import { WORKING_STAV } from '@/lib/radar/normalize';
import type { RadarSuggestions, SuggestRow, SuggestVerdikt } from '@/lib/radar/suggest';

// ── Typy z API ──────────────────────────────────────────────────────────

type Zdroj = { zdroj: 'AUKRO' | 'EBAY'; dostupne: boolean | null; chyba: string | null; posledni_beh: string | null; posledni_pruchod: string | null; pruchod_nalezeno: number | null };
type Status = {
  busy: boolean;
  config: { limitCzk: number; brands: string[] };
  predpoklady: { servis: number; poplatkyPct: number; cilZisk: number; rezervaPct: number; limitCzk: number };
  zdroje: Zdroj[];
  verdikty: Record<string, number>;
  presnost: { aukce: number; medianChybaPct: number | null };
  nakupy: { koupeno: number; prodano: number; medianChybaPct: number | null };
  nejlepsi: { id: number; zisk: number; verdikt: string | null; model: string | null } | null;
  koncibrzy: number;
  pocty: { aktivni: number; kandidati: number; prodano: number; srovnani: number; prodano_funkcni: number; prodano_nefunkcni: number; ceka_na_vysledek: number };
};
type ListResult = { items: RadarItem[]; total: number; page: number; pageSize: number; verdikty: Record<string, number>; znacky: { znacka: string; pocet: number }[] };

type View = 'kandidati' | 'prodane' | 'znacky';
type Filters = { verdikt: string; zdroj: string; format: string; stav: string; znacka: string; q: string; sort: string };
const DEFAULT_FILTERS: Filters = { verdikt: 'doporucene', zdroj: '', format: '', stav: '', znacka: '', q: '', sort: 'zisk' };

// ── Formátování ─────────────────────────────────────────────────────────

const kc = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} Kč`);
const num = (n: number) => Math.round(n).toLocaleString('cs-CZ');
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '—');
const brandName = (b: string) => (b === 'glashutte' ? 'Glashütte' : b === 'iwc' ? 'IWC' : b.replace(/(^| )\w/g, c => c.toUpperCase()));
const plural = (n: number, one: string, few: string, many: string) => `${num(n)} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

/** „končí za 2 d 4 h" / „za 35 min" / „skončila". */
function endsIn(iso: string | null, now: number): { text: string; soon: boolean } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { text: 'skončila', soon: false };
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  const text = d >= 1 ? `${d} d ${h % 24} h` : h >= 1 ? `${h} h ${min % 60} min` : `${min} min`;
  return { text: `končí za ${text}`, soon: ms < 6 * 3600_000 };
}

const VERDIKT: Record<string, { label: string; cls: string; dot: string; bar: string }> = {
  VYHODNE: { label: 'Výhodné', cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10', dot: 'bg-emerald-500', bar: 'bg-emerald-500' },
  NA_HRANE: { label: 'Na hraně', cls: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10', dot: 'bg-amber-500', bar: 'bg-amber-500' },
  NEVYHODNE: { label: 'Nevýhodné', cls: 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/5', dot: 'bg-red-500', bar: 'bg-red-500/60' },
  NAD_LIMIT: { label: 'Nad limit', cls: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/5', dot: 'bg-violet-500', bar: 'bg-violet-500/60' },
  MALO_DAT: { label: 'Málo dat', cls: 'text-[var(--text-muted)] border-[var(--border-strong)]', dot: 'bg-gray-400', bar: 'bg-gray-400/50' },
  MIMO: { label: 'Mimo', cls: 'text-[var(--text-faint)] border-[var(--border-color)]', dot: 'bg-gray-500', bar: 'bg-gray-500/40' },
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
  { key: 'zisk', label: 'Nejlepší nahoře' },
  { key: 'konec', label: 'Končí nejdřív' },
  { key: 'cena', label: 'Nejlevnější' },
  { key: 'nove', label: 'Nejnovější' },
  { key: 'jistota', label: 'Nejjistější odhad' },
];

// ── Styly (stejný jazyk jako Dashboard / Profit AI) ─────────────────────

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)]';
const label = 'text-[9px] uppercase tracking-[0.18em] font-semibold text-[var(--text-faint)]';
const chip = (on: boolean) => `h-7 px-2.5 inline-flex items-center gap-1.5 text-[9.5px] uppercase tracking-widest font-semibold border rounded-sm whitespace-nowrap transition-colors touch-manipulation ${
  on ? 'border-blue-500/50 bg-blue-600/10 text-blue-500 dark:text-blue-400' : 'border-[var(--border-strong)] text-[var(--text-faint)] hover:text-[var(--text-main)] hover:border-[var(--text-faint)]'}`;
const select = 'h-7 px-2 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[10.5px] rounded-sm text-[var(--text-main)] focus:outline-none focus:border-blue-500';
const btn = 'h-8 px-3 border border-[var(--border-strong)] text-[10px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 inline-flex items-center gap-2 disabled:opacity-50 rounded-sm touch-manipulation transition-colors';
const linkBtn = 'text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-blue-400 inline-flex items-center gap-1 touch-manipulation transition-colors';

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
    if (view === 'znacky') { setLoading(false); return; } // značky si načítá BrandsView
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
  /** Na kusy v nabídce s danými filtry (ze souhrnu nahoře / ze záložky Značky). */
  const showCandidates = (patch: Partial<Filters>) => { setQInput(''); setView('kandidati'); setList(null); setF({ ...DEFAULT_FILTERS, ...patch }); };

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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4 short:pb-2.5">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <Radar className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" /> Watch Radar
          </h1>
          <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] mt-1">Nefunkční hodinky a kusy bez uvedeného stavu z Aukra a eBay · ocenění po opravě</p>
          <SourceLine status={status} />
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button type="button" onClick={() => setSettingsOpen(o => !o)} className={`${btn} ${settingsOpen ? 'border-blue-500/60 bg-blue-600/10' : ''}`} aria-expanded={settingsOpen}>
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

      {/* SOUHRN */}
      {status && <Summary status={status} onPick={showCandidates} onBrands={() => switchView('znacky')} />}

      {/* POHLED + FILTRY */}
      <section className={card}>
        <div className="flex border-b border-[var(--border-strong)] bg-[var(--bg-main)] overflow-x-auto no-scrollbar">
          {([
            ['kandidati', 'Ke koupi', ShoppingCart, status ? status.pocty.kandidati - (status.verdikty.MIMO ?? 0) : null],
            ['prodane', 'Prodané', History, status?.pocty.srovnani],
            ['znacky', 'Značky', Layers, null],
          ] as const).map(([v, lbl, Icon, n]) => (
            <button key={v} type="button" onClick={() => switchView(v)} aria-pressed={view === v}
              className={`flex-1 sm:flex-none px-3 sm:px-5 h-10 short:h-9 inline-flex items-center justify-center gap-2 text-[10px] uppercase tracking-[0.18em] font-semibold border-b-2 -mb-px whitespace-nowrap touch-manipulation transition-colors ${
                view === v ? 'border-blue-500 text-[var(--text-main)] bg-[var(--bg-card)]' : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
              <Icon className={`w-3.5 h-3.5 ${view === v ? 'text-blue-400' : ''}`} />
              {lbl}{n != null && <span className="font-mono text-[var(--text-faint)] tracking-normal">{num(n)}</span>}
            </button>
          ))}
        </div>

        {view !== 'znacky' && <div className="p-3 sm:p-4 short:p-2.5 space-y-2.5">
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
              <Segmented value={f.stav} onChange={v => set({ stav: v })} options={[['', 'Vše'], ['funkcni', 'Funkční'], ['nefunkcni', 'Nefunkční'], ['neuveden', 'Neuveden']]} label="Stav" />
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
        </div>}
      </section>

      {view === 'znacky' && status && <BrandsView status={status} onStatus={setStatus} onShowBrand={b => showCandidates({ verdikt: 'vse', znacka: b })} />}

      {/* VÝPIS */}
      {view !== 'znacky' && <>
        {notValued && view === 'kandidati' && (
          <p className="text-[11px] text-[var(--text-faint)] border border-[var(--border-color)] px-3 py-2">
            Radar nabídky ještě neocenil — ocenění proběhne při nejbližším běhu (do 10 minut od spuštění Hubu).
          </p>
        )}
        {listError && <p className="text-xs text-red-400">{listError}</p>}
        {!list && loading && <p className="text-[11px] text-[var(--text-faint)] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Načítám…</p>}

        {view === 'kandidati' && list && f.verdikt === 'doporucene' && status && (
          <HiddenHint verdikty={list.verdikty} assume={status.predpoklady} empty={list.items.length === 0} onShowAll={() => set({ verdikt: 'vse' })} />
        )}
        {list && list.items.length === 0 && !loading && !(view === 'kandidati' && f.verdikt === 'doporucene') && (
          <p className="text-[11px] text-[var(--text-faint)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">
            {view === 'kandidati' ? 'Žádná nabídka neodpovídá filtrům.' : 'Zatím žádné prodané kusy — radar je sbírá z aukcí, které skončí.'}
          </p>
        )}
        {list && list.items.length > 0 && (
          <>
            <p className={label}>
              {num(list.total)} {view === 'kandidati' ? 'nabídek' : 'prodaných kusů'}
              {status && view === 'kandidati' && <> · limit {kc(status.config.limitCzk)} až k tobě</>}
            </p>
            <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 auto-rows-fr gap-3 short:gap-2.5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
              {list.items.map(it => (view === 'kandidati'
                ? <CandidateCard key={it.id} it={it} now={now} assume={status?.predpoklady ?? null} />
                : <SoldCard key={it.id} it={it} />))}
            </div>
            {list.items.length < list.total && (
              <div className="flex justify-center">
                <button type="button" onClick={() => load(list.page + 1)} disabled={loading} className={btn}>
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />} Načíst další ({num(list.total - list.items.length)})
                </button>
              </div>
            )}
          </>
        )}
      </>}
    </div>
  );
}

// ── Hlavička a souhrn ───────────────────────────────────────────────────

function SourceLine({ status }: { status: Status | null }) {
  if (!status) return <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] mt-2">Načítám stav…</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]">
      {status.zdroje.map(z => (
        <span key={z.zdroj} title={z.chyba ?? (z.pruchod_nalezeno != null ? `poslední průchod našel ${z.pruchod_nalezeno} nabídek` : undefined)}
          className="inline-flex items-center gap-1.5 h-5 px-2 border border-[var(--border-color)] rounded-sm">
          <span className={`w-1.5 h-1.5 rounded-full ${z.dostupne === false ? 'bg-amber-500' : z.dostupne ? 'bg-emerald-500' : 'bg-gray-400'}`} />
          {z.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} <span className="font-mono normal-case tracking-normal">{z.posledni_pruchod ? time(z.posledni_pruchod) : '—'}</span>
        </span>
      ))}
      {status.presnost.medianChybaPct != null && (
        <span className="h-5 px-2 inline-flex items-center border border-[var(--border-color)] rounded-sm" title="Medián odchylky odhadu konečné ceny aukce od skutečnosti">
          přesnost aukcí ±{status.presnost.medianChybaPct} % ({status.presnost.aukce})
        </span>
      )}
      {status.nakupy.koupeno > 0 && (
        <span className="h-5 px-2 inline-flex items-center border border-[var(--border-color)] rounded-sm" title="Kusy, u kterých jsi dal „Koupil jsem“. Po prodeji radar porovná svůj odhad prodejní ceny se skutečností.">
          koupeno přes radar {status.nakupy.koupeno}
          {status.nakupy.medianChybaPct != null && <> · odhad prodeje ±{status.nakupy.medianChybaPct} % ({status.nakupy.prodano})</>}
        </span>
      )}
    </div>
  );
}

function Tile({ title, icon: Icon, value, sub, tone, onClick }: {
  title: string; icon: typeof TrendingUp; value: string; sub?: string; tone?: 'good' | 'warn' | 'muted'; onClick?: () => void;
}) {
  const valueCls = tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'warn' ? 'text-red-500 dark:text-red-400' : tone === 'muted' ? 'text-[var(--text-faint)]' : 'text-[var(--text-main)]';
  const body = (
    <>
      <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
        <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate">{title}</span>
        <Icon className="w-3.5 h-3.5 flex-shrink-0" />
      </div>
      <div className={`text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium truncate mt-1 ${valueCls}`}>{value}</div>
      {sub && <div className="text-[9.5px] text-[var(--text-faint)] truncate">{sub}</div>}
    </>
  );
  const cls = 'bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-4 short:p-2.5 flex flex-col justify-between min-h-[4.75rem] sm:min-h-[6.25rem] short:min-h-[3.9rem] text-left min-w-0';
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} hover:border-blue-500/50 transition-colors touch-manipulation`}>{body}</button>
    : <div className={cls}>{body}</div>;
}

function Summary({ status, onPick, onBrands }: { status: Status; onPick: (p: Partial<Filters>) => void; onBrands: () => void }) {
  const v = status.verdikty;
  const rec = (v.VYHODNE ?? 0) + (v.NA_HRANE ?? 0);
  const real = status.pocty.kandidati - (v.MIMO ?? 0);
  const best = status.nejlepsi;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 short:gap-2">
      <Tile title="Doporučené" icon={Sparkles} value={num(rec)} tone={rec ? 'good' : 'muted'}
        sub={`${v.VYHODNE ?? 0} výhodných · z ${num(real)} kusů`} onClick={() => onPick({ verdikt: 'doporucene' })} />
      <Tile title="Nejlepší zisk" icon={TrendingUp} value={best ? kc(best.zisk) : '—'} tone={best ? (best.zisk >= 0 ? 'good' : 'warn') : 'muted'}
        sub={best ? best.model ?? 'neznámý model' : 'zatím nic doporučeného'} onClick={best ? () => onPick({ verdikt: 'doporucene', sort: 'zisk' }) : undefined} />
      <Tile title="Končí do 24 h" icon={Timer} value={num(status.koncibrzy)} tone={status.koncibrzy ? undefined : 'muted'}
        sub="doporučené aukce" onClick={() => onPick({ verdikt: 'doporucene', format: 'AUKCE', sort: 'konec' })} />
      <Tile title="Data pro ceny" icon={Database} value={num(status.pocty.srovnani)}
        sub="prodaných kusů → značky" onClick={onBrands} />
    </div>
  );
}

/**
 * Doporučené ukazují jen výhodné a na hraně — tady je vidět, kolik kusů radar skryl a proč,
 * ať nevzniká dojem, že nic nenašel (Prim: 88 kusů, všechny „nevýhodné" kvůli servisu).
 */
function HiddenHint({ verdikty, assume, empty, onShowAll }: { verdikty: Record<string, number>; assume: Status['predpoklady']; empty: boolean; onShowAll: () => void }) {
  const parts = ([['NEVYHODNE', 'nevýhodných'], ['NAD_LIMIT', 'nad limit'], ['MALO_DAT', 's málem dat'], ['MIMO', 'mimo (díly, dámské, nekompletní)']] as const)
    .filter(([k]) => (verdikty[k] ?? 0) > 0);
  const hidden = parts.reduce((a, [k]) => a + verdikty[k], 0);
  if (!hidden && !empty) return null;
  return (
    <div className={`${empty ? 'border border-dashed border-[var(--border-strong)] px-4 py-5' : 'border-l-2 border-[var(--border-strong)] pl-3 py-1'} text-[10.5px] text-[var(--text-faint)] leading-relaxed`}>
      {empty && <p className="text-[11.5px] text-[var(--text-main)] mb-1.5 flex items-center gap-2"><Info className="w-3.5 h-3.5 text-blue-400" /> Teď tu nic výhodného není — radar hlídá dál.</p>}
      {hidden > 0 && (
        <p className="flex flex-wrap items-center gap-x-1.5">
          <EyeOff className="w-3 h-3" />
          <span>Skryto {plural(hidden, 'kus', 'kusy', 'kusů')}: {parts.map(([k, t]) => `${num(verdikty[k])} ${t}`).join(' · ')}.</span>
          <button type="button" onClick={onShowAll} className="text-blue-500 dark:text-blue-400 hover:underline">Zobrazit vše</button>
        </p>
      )}
      {empty && (verdikty.NEVYHODNE ?? 0) > 0 && (
        <p className="mt-1">
          Nevýhodné = po servisu {kc(assume.servis)}, poplatcích {assume.poplatkyPct} % a rezervě {assume.rezervaPct} % nezbude cílový zisk {kc(assume.cilZisk)}.
          Servis a cílový zisk se nastavují v <Link href="/market" className="text-blue-500 dark:text-blue-400 hover:underline">Profit AI</Link>.
        </p>
      )}
    </div>
  );
}

// ── Drobné části ────────────────────────────────────────────────────────

function Segmented({ value, onChange, options, label: aria }: { value: string; onChange: (v: string) => void; options: [string, string][]; label: string }) {
  return (
    <div className="inline-flex border border-[var(--border-strong)] rounded-sm overflow-hidden" role="group" aria-label={aria}>
      {options.map(([v, l]) => (
        <button key={v || 'all'} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={`h-7 px-2.5 text-[9.5px] uppercase tracking-widest font-semibold touch-manipulation transition-colors ${value === v ? 'bg-blue-600/10 text-blue-500 dark:text-blue-400' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function SourceBadge({ zdroj, overlay }: { zdroj: string; overlay?: boolean }) {
  return (
    <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-sm border ${overlay ? 'bg-black/70 backdrop-blur-sm' : ''} ${
      zdroj === 'AUKRO' ? 'text-orange-500 dark:text-orange-400 border-orange-500/50' : 'text-sky-500 dark:text-sky-400 border-sky-500/50'}`}>
      {zdroj === 'AUKRO' ? 'Aukro' : 'eBay'}
    </span>
  );
}

function FormatBadge({ it, now }: { it: RadarItem; now: number }) {
  const auction = it.format !== 'KUP_TED';
  const end = auction ? endsIn(it.konec, now) : null;
  return (
    <span className="inline-flex items-center gap-1 text-[9.5px] text-[var(--text-muted)] flex-wrap">
      {auction ? <Gavel className="w-3 h-3" /> : <ShoppingCart className="w-3 h-3" />}
      <span className="uppercase tracking-widest font-semibold">{auction ? (it.format === 'AUKCE_KUP_TED' ? 'Aukce + Kup teď' : 'Aukce') : 'Kup teď'}</span>
      {end && <span className={end.soon ? 'text-red-500 dark:text-red-400 font-semibold' : ''}>· {end.text}</span>}
      {auction && it.prihazujici != null && <span>· {it.prihazujici} {it.prihazujici === 1 ? 'přihazující' : 'přihazujících'}</span>}
    </span>
  );
}

function Photo({ it, big }: { it: RadarItem; big?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <a href={it.url} target="_blank" rel="noreferrer noopener" aria-label="Otevřít inzerát"
      className={`relative flex-shrink-0 bg-[var(--bg-main)] border border-[var(--border-color)] overflow-hidden group/photo ${big ? 'w-24 h-24 sm:w-28 sm:h-28 short:w-20 short:h-20' : 'w-16 h-16'}`}>
      {it.foto && !broken
        // Cizí CDN (Aukro / eBay): bez Referer, ať se nikam neposílá adresa Hubu.
        ? <img src={it.foto} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="w-full h-full object-cover transition-transform duration-300 group-hover/photo:scale-105" />
        : <span className="w-full h-full flex items-center justify-center text-[var(--text-faint)]"><Radar className="w-5 h-5" /></span>}
      <span className="absolute left-1 bottom-1"><SourceBadge zdroj={it.zdroj} overlay /></span>
    </a>
  );
}

function Row({ label: l, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'font-semibold text-[var(--text-main)] border-t border-[var(--border-color)] pt-1 mt-1' : muted ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}>
      <span>{l}</span><span className="font-mono">{value}</span>
    </div>
  );
}

function Cell({ title, children, sub }: { title: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="px-3 short:px-2.5 py-2 min-w-0">
      <p className={label}>{title}</p>
      <div className="font-mono text-[12.5px] text-[var(--text-main)] truncate">{children}</div>
      {sub && <div className="text-[9.5px] text-[var(--text-faint)] truncate">{sub}</div>}
    </div>
  );
}

// ── Karta kandidáta ─────────────────────────────────────────────────────

function CandidateCard({ it, now, assume }: { it: RadarItem; now: number; assume: Status['predpoklady'] | null }) {
  // Jeden rozbalený panel na kartu: výpočet, nebo formulář „Koupil jsem" (oba leží přes karty pod ní).
  const [panel, setPanel] = useState<'calc' | 'buy' | null>(null);
  const open = panel === 'calc';
  const o = it.odhad;
  const v = o ? VERDIKT[o.verdikt] ?? VERDIKT.MALO_DAT : null;
  const auction = it.format !== 'KUP_TED';
  const priceNow = auction ? it.cena_czk : (it.cena_kup_ted_czk ?? it.cena_czk);
  const orig = it.cena_puvodni != null ? `${it.cena_puvodni.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${it.mena === 'EUR' ? '€' : it.mena}` : null;
  const noBid = auction && o?.maxPrihoz != null && o.maxPrihoz <= priceNow;
  const ref = useRef<HTMLElement>(null);

  // Panel přes karty pod ní: zavře ho Esc nebo klik mimo kartu.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null); };
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setPanel(null); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [panel]);

  return (
    <article ref={ref} className={`${card} relative h-full flex flex-col transition-colors hover:border-blue-500/40 ${panel ? 'z-30 border-blue-500/50' : ''}`}>
      <span className={`absolute inset-x-0 top-0 h-0.5 ${v?.bar ?? 'bg-transparent'}`} aria-hidden />

      <div className="p-3 short:p-2.5 flex gap-3 flex-1">
        <Photo it={it} big />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap min-h-[1rem]">
            {it.model && <span className="text-[11px] font-semibold text-[var(--text-main)] truncate">{it.model}</span>}
            {it.nove && <span className="text-[8.5px] font-bold uppercase tracking-widest text-blue-500 dark:text-blue-400">nové</span>}
          </div>
          <a href={it.url} target="_blank" rel="noreferrer noopener" className="block text-[11px] leading-snug text-[var(--text-muted)] hover:text-blue-400 line-clamp-2 min-h-[2.75em]" title={it.nazev}>{it.nazev}</a>
          <FormatBadge it={it} now={now} />
          {it.chybi ? (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 flex items-start gap-1 leading-snug" title={it.chybi.jiste ? 'Prodejce to píše v popisu' : 'Ve výčtu klíčových slov — nemusí platit, ověř na fotkách'}>
              <AlertTriangle className="w-3 h-3 mt-px flex-shrink-0" />
              <span className="line-clamp-2">{it.chybi.jiste ? 'Popis: ' : 'Popis (výčet slov): '}„{it.chybi.veta}“</span>
            </p>
          ) : !it.popisCten && (
            <p className="text-[9.5px] text-[var(--text-faint)]">popis nečten</p>
          )}
          <PhotoCheck f={it.fotoAi} />
        </div>
      </div>

      {/* Čísla: cena · po opravě · zisk */}
      <div className="grid grid-cols-3 border-y border-[var(--border-color)] bg-[var(--bg-main)]/50 divide-x divide-[var(--border-color)]">
        <Cell title={auction ? 'Příhoz teď' : 'Cena'} sub={orig ?? (o?.nakup.postovne != null ? `+ pošta ${kc(o.nakup.postovne)}` : undefined)}>{kc(priceNow)}</Cell>
        <Cell title="Po opravě" sub={o?.prodej ? `střed ${num(o.prodej.stred)}` : undefined}>
          {o?.prodej ? `${num(o.prodej.nizky)}–${num(o.prodej.vysoky)}` : '—'}
        </Cell>
        {/* Aukce: rozhoduje max. příhoz a šance na výhru. Kup teď: obvyklý zisk (spodní odhad pod ním). */}
        {auction && o?.maxPrihoz != null ? (
          <Cell title="Přihoď max." sub={noBid ? 'už se nevyplatí' : o.sance != null ? `šance na výhru ~${Math.round(o.sance * 100)} %` : 'šance neznámá'}>
            <span className={noBid ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>{noBid ? 'nepřihazovat' : kc(o.maxPrihoz)}</span>
          </Cell>
        ) : o?.ziskStredni != null ? (
          <Cell title="Zisk" sub={o.ziskNizky != null ? `opatrně ${kc(o.ziskNizky)}` : undefined}>
            <span className={o.ziskStredni >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}>{kc(o.ziskStredni)}</span>
          </Cell>
        ) : <Cell title="Zisk">—</Cell>}
      </div>

      <div className="px-3 short:px-2.5 py-2.5 space-y-2 flex flex-col">
        {o && v && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 border rounded-sm ${v.cls}`}>{v.label}</span>
            {o.jistota > 0 && <Confidence value={o.jistota} />}
            {it.stav_kod === 'NEZNAMY' && <span className="text-[9px] uppercase tracking-widest px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400" title="Prodejce neuvedl, jestli hodinky jdou — ověř v popisu a na fotkách">stav neuveden</span>}
            {auction && o.ziskStredni != null && !noBid && (
              <span className="text-[10px] text-[var(--text-faint)]" title="Zisk, kdyby aukce skončila za obvyklou cenu podobných kusů">při obvyklé ceně {kc(o.ziskStredni)}</span>
            )}
          </div>
        )}
        {/* Důvod vždy na dva řádky (celý v bublině), ať jsou karty stejně vysoké. */}
        <p className="text-[10px] text-[var(--text-faint)] leading-snug line-clamp-2 min-h-[2.6em]" title={o?.duvod ?? undefined}>{o?.duvod ?? ''}</p>

        <div className="pt-1 flex items-center justify-between gap-x-3 gap-y-2 flex-wrap">
          <div className="flex items-center gap-3">
            {o?.prodej && (
              <button type="button" onClick={() => setPanel(p => (p === 'calc' ? null : 'calc'))} aria-expanded={open} className={linkBtn}>
                <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} /> Výpočet
              </button>
            )}
            <a href={it.url} target="_blank" rel="noreferrer noopener" className={linkBtn}>
              {it.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <Bought it={it} open={panel === 'buy'} onOpen={x => setPanel(x ? 'buy' : null)}
            suggested={auction ? priceNow + (o?.nakup.postovne ?? 0) + (o?.nakup.poplatek ?? 0) : (o?.nakup.celkem ?? priceNow)} />
        </div>

        {open && o?.prodej && (
          <div role="dialog" aria-label="Výpočet zisku"
            className="absolute left-[-1px] right-[-1px] top-[calc(100%-1px)] z-30 bg-[var(--bg-card)] border border-blue-500/50 border-t-[var(--border-color)] shadow-2xl shadow-black/50 px-3 py-2.5 text-[10.5px] space-y-0.5 max-h-[70vh] overflow-y-auto">
            <Row label={auction ? (o.konecnaZnama ? 'Zboží (odhad konečné ceny)' : 'Zboží (zatím příhoz)') : 'Zboží'} value={kc(o.nakup.zbozi)} />
            {o.nakup.postovne != null && <Row label="Poštovné" value={kc(o.nakup.postovne)} />}
            {o.nakup.poplatek > 0 && <Row label="Aukro služby (odhad)" value={kc(o.nakup.poplatek)} />}
            {o.nakup.dph > 0 && <Row label="DPH při dovozu 21 %" value={kc(o.nakup.dph)} />}
            <Row label="Nákup až k tobě" value={kc(o.nakup.celkem)} strong />
            <div className="h-1.5" />
            <Row label="Prodej po opravě (obvyklá cena)" value={kc(o.prodej.stred)} />
            {assume && <Row label={`Servis ${kc(assume.servis)} + rezerva ${assume.rezervaPct} % + poplatky ${assume.poplatkyPct} %`}
              value={`−${kc(Math.round(assume.servis + o.prodej.stred * (assume.rezervaPct + assume.poplatkyPct) / 100))}`} />}
            <Row label="− nákup" value={`−${kc(o.nakup.celkem)}`} />
            <Row label="Zisk" value={o.ziskStredni != null ? kc(o.ziskStredni) : 'až podle konečné ceny'} strong />
            <Row label={`Opatrně (prodej za ${kc(o.prodej.nizky)})`} value={o.ziskNizky != null ? kc(o.ziskNizky) : '—'} muted />
            {auction && o.maxPrihoz != null && (
              <p className="text-[var(--text-faint)] pt-1.5 leading-snug">
                Max. příhoz {kc(o.maxPrihoz)} = nejvyšší cena, při které zbyde cílový zisk {assume ? kc(assume.cilZisk) : ''} při obvyklé ceně a ani při spodní ceně se neprodělá.
                {o.sance != null && ` Tolik nebo míň stálo ~${Math.round(o.sance * 100)} % podobných aukcí.`}
              </p>
            )}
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

/**
 * „Koupil jsem" → Flip zakázka s nákupní cenou (Profit AI s ní počítá v maržích, radar po prodeji porovná odhad).
 * Cena se předvyplní (u aukce příhoz + poštovné) — zapiš, kolik jsi opravdu zaplatil.
 */
function Bought({ it, suggested, open, onOpen }: { it: RadarItem; suggested: number; open: boolean; onOpen: (open: boolean) => void }) {
  const [zakazka, setZakazka] = useState<number | null>(it.zakazkaId);
  const [cena, setCena] = useState(String(Math.round(suggested)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (zakazka) return (
    <Link href={`/orders/${zakazka}`} className="text-[9.5px] uppercase tracking-widest font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1">
      <Check className="w-3 h-3" /> Koupeno · #{zakazka}
    </Link>
  );
  if (!open) return (
    <button type="button" onClick={() => { setCena(String(Math.round(suggested))); setErr(''); onOpen(true); }} className="h-7 px-2.5 border border-[var(--border-strong)] rounded-sm text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-muted)] hover:text-emerald-500 hover:border-emerald-500/50 inline-flex items-center gap-1.5 touch-manipulation transition-colors">
      <PackageCheck className="w-3 h-3" /> Koupil jsem
    </button>
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(cena.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) { setErr('Zadej zaplacenou cenu v Kč (do 1 000 000).'); return; }
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/radar/koupeno', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, cenaCzk: n }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Zakázku se nepodařilo založit');
      setZakazka(d.zakazkaId);
      onOpen(false);
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Zakázku se nepodařilo založit'); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') onOpen(false); }}
      className="absolute left-[-1px] right-[-1px] top-[calc(100%-1px)] z-30 bg-[var(--bg-card)] border border-emerald-500/50 shadow-2xl shadow-black/50 px-3 py-2.5 space-y-1.5">
      <label className="block text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)]" htmlFor={`koupeno-${it.id}`}>Zaplaceno celkem vč. poštovného (Kč)</label>
      <div className="flex gap-1.5">
        <input id={`koupeno-${it.id}`} type="text" inputMode="numeric" value={cena} onChange={e => setCena(e.target.value)} autoFocus
          className="h-8 px-2.5 w-28 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] font-mono" />
        <button type="submit" disabled={busy} className={btn}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5 text-emerald-500" />} Založit flip
        </button>
        <button type="button" onClick={() => onOpen(false)} aria-label="Zrušit" className="h-8 px-2 text-[var(--text-faint)] hover:text-[var(--text-main)]"><X className="w-4 h-4" /></button>
      </div>
      <p className="text-[9.5px] text-[var(--text-faint)] leading-snug">Založí Flip zakázku ve stavu Přijato s touto nákupní cenou a odkazem na inzerát.</p>
      {err && <p className="text-[10.5px] text-red-400">{err}</p>}
    </form>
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
      <span className="w-12 h-1 bg-[var(--border-strong)] rounded-full overflow-hidden"><span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, value)}%` }} /></span>
      jistota {value} %
    </span>
  );
}

function SoldCard({ it }: { it: RadarItem }) {
  // Prodaný kus bez uvedeného stavu radar počítá do obojího (s nižší vahou) → vlastní štítek, ne „Funkční".
  const working = (WORKING_STAV as readonly string[]).includes(it.stav_kod);
  const unknown = it.stav_kod === 'NEZNAMY';
  return (
    <article className={`${card} relative h-full p-3 short:p-2.5 flex gap-3 overflow-hidden transition-colors hover:border-blue-500/40`}>
      <span className={`absolute inset-y-0 left-0 w-0.5 ${working ? 'bg-emerald-500' : 'bg-gray-400/60'}`} aria-hidden />
      <Photo it={it} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded-sm border ${working ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40' : 'text-[var(--text-muted)] border-[var(--border-strong)]'}`}>
            {working ? 'Funkční' : unknown ? 'Stav neuveden' : 'Nefunkční'}
          </span>
          {it.model && <span className="text-[10.5px] font-semibold text-[var(--text-main)] truncate">{it.model}</span>}
        </div>
        <a href={it.url} target="_blank" rel="noreferrer noopener" className="block text-[11px] leading-snug text-[var(--text-muted)] hover:text-blue-400 line-clamp-2" title={it.nazev}>{it.nazev}</a>
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-[13px] text-[var(--text-main)]">{kc(it.konecna_cena_czk)}</span>
          <span className="text-[9.5px] text-[var(--text-faint)]">{date(it.uzavreno_kdy)}{it.format !== 'KUP_TED' && it.prihazujici != null && ` · ${it.prihazujici} přihaz.`}</span>
        </div>
      </div>
    </article>
  );
}

// ── Navržené značky ─────────────────────────────────────────────────────

const SUGGEST: Record<SuggestVerdikt, { label: string; cls: string; bar: string }> = {
  NAVRH: { label: 'Vyplatí se', cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10', bar: 'bg-emerald-500' },
  SLIBNE: { label: 'Slibné · málo dat', cls: 'text-teal-600 dark:text-teal-400 border-teal-500/40 bg-teal-500/5', bar: 'bg-teal-500' },
  TENKE: { label: 'Malá marže', cls: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10', bar: 'bg-amber-500' },
  NEVYPLATI: { label: 'Nevyplatí se', cls: 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/5', bar: 'bg-red-500/60' },
  MALO_DAT: { label: 'Málo dat', cls: 'text-[var(--text-muted)] border-[var(--border-strong)]', bar: 'bg-gray-400/50' },
};
const JISTOTA = { dobra: 'dost dat', stredni: 'středně dat', nizka: 'málo dat' } as const;

function BrandsView({ status, onStatus, onShowBrand }: { status: Status; onStatus: (s: Status) => void; onShowBrand: (b: string) => void }) {
  const [data, setData] = useState<RadarSuggestions | null>(null);
  const [err, setErr] = useState('');
  const [showThin, setShowThin] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/radar/znacky', { cache: 'no-store' })
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Značky se nenačetly'); if (alive) setData(d); })
      .catch(e => { if (alive) setErr(e instanceof Error ? e.message : 'Značky se nenačetly'); });
    return () => { alive = false; };
  }, []);

  const watch = async (b: string) => {
    const brands = [...new Set([...status.config.brands, b])];
    if (brands.length > 20) { setSaveErr('Sledovat jde nejvýš 20 značek — nějakou odeber v Nastavení.'); return; }
    setSaving(b); setSaveErr('');
    try {
      const r = await fetch('/api/radar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'config', brands }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Uložení selhalo');
      onStatus(d);
    } catch (e) { setSaveErr(e instanceof Error ? e.message : 'Uložení selhalo'); }
    finally { setSaving(null); }
  };

  if (err) return <p className="text-xs text-red-400">{err}</p>;
  if (!data) return <p className="text-[11px] text-[var(--text-faint)] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Počítám…</p>;

  const watched = status.config.brands;
  const main = data.znacky.filter(z => z.verdikt !== 'MALO_DAT' || watched.includes(z.znacka));
  const thin = data.znacky.filter(z => z.verdikt === 'MALO_DAT' && !watched.includes(z.znacka));
  const a = data.predpoklady;

  return (
    <div className="space-y-3">
      <div className="border-l-2 border-blue-500/50 pl-3 text-[10.5px] text-[var(--text-faint)] leading-relaxed">
        <p className="text-[11.5px] text-[var(--text-main)]">Které značky se vyplatí kupovat nefunkční a prodávat po opravě.</p>
        <p>
          Prodej po opravě = prodané funkční kusy na Aukru a tvé flipy. Nákup = prodané nefunkční kusy (+ poštovné{data.postovne != null ? ` ~${kc(data.postovne)}` : ''} a poplatek Aukra),
          jinak levnější čtvrtina dnešních nabídek Kup teď. Náklady = servis {kc(a.servis)} + poplatky {a.poplatkyPct} % + rezerva {a.rezervaPct} %.
          {data.sbiraOd && <> Radar sbírá od {date(data.sbiraOd)} — čím déle běží, tím přesnější to je.</>}
        </p>
      </div>
      {saveErr && <p className="text-xs text-red-400">{saveErr}</p>}
      {main.length === 0 && (
        <p className="text-[11px] text-[var(--text-faint)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">Zatím žádná značka nemá dost dat. Radar je sbírá z aukcí, které skončí.</p>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 items-start gap-3 short:gap-2.5">
        {main.map(z => <BrandCard key={z.klic} z={z} watched={watched.includes(z.znacka)} saving={saving === z.znacka} onWatch={() => watch(z.znacka)} onShow={() => onShowBrand(z.znacka)} />)}
      </div>
      {thin.length > 0 && (
        <div className={card}>
          <button type="button" onClick={() => setShowThin(x => !x)} aria-expanded={showThin}
            className="w-full px-3 py-2.5 flex items-center justify-between text-[10px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)] touch-manipulation">
            <span>Další značky s málem dat ({thin.length})</span><ChevronDown className={`w-3.5 h-3.5 transition-transform ${showThin ? 'rotate-180' : ''}`} />
          </button>
          {showThin && (
            <ul className="border-t border-[var(--border-color)] divide-y divide-[var(--border-color)]">
              {thin.map(z => (
                <li key={z.klic} className="px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 text-[10.5px]">
                  <button type="button" onClick={() => onShowBrand(z.znacka)} className="font-semibold text-[var(--text-main)] hover:text-blue-400 text-left sm:w-32 flex-shrink-0">{z.nazev}</button>
                  <span className="text-[var(--text-faint)] leading-snug flex-1">{z.duvod}</span>
                  {z.nabidka.aktivni > 0 && <span className="text-[var(--text-muted)] whitespace-nowrap">{plural(z.nabidka.aktivni, 'kus', 'kusy', 'kusů')} v nabídce</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Kam jdou peníze z prodeje jednoho kusu: nákup | servis + poplatky + rezerva | zisk.
 * Při prodělku je pruh delší než prodejní cena a svislá čárka ukazuje, kde prodej končí.
 */
function MarginBar({ z }: { z: SuggestRow }) {
  if (!z.prodej || !z.nakup || !z.zisk) return null;
  const sale = z.prodej.stred;
  const buy = z.nakup.stred;
  const costs = Math.max(0, sale - buy - z.zisk.stredni);
  const profit = z.zisk.stredni;
  const total = Math.max(sale, buy + costs);
  const pct = (x: number) => `${Math.max(0, (x / total) * 100)}%`;
  const segs = [
    { key: 'nakup', label: 'nákup', value: buy, cls: 'bg-slate-400 dark:bg-slate-500' },
    { key: 'naklady', label: 'servis + poplatky', value: costs, cls: 'bg-amber-500/80' },
    ...(profit > 0 ? [{ key: 'zisk', label: 'zisk', value: profit, cls: 'bg-emerald-500' }] : []),
  ].filter(s => s.value > 0);
  return (
    <div className="space-y-1.5" aria-label={`Z prodeje ${kc(sale)}: nákup ${kc(buy)}, servis a poplatky ${kc(costs)}, ${profit >= 0 ? `zisk ${kc(profit)}` : `prodělek ${kc(-profit)}`}`}>
      <div className="relative h-2.5">
        <div className="absolute inset-0 flex gap-[2px]">
          {segs.map(s => (
            <span key={s.key} title={`${s.label}: ${kc(s.value)}`} style={{ width: pct(s.value) }} className={`h-full first:rounded-l-full last:rounded-r-full ${s.cls}`} />
          ))}
        </div>
        {profit < 0 && (
          <span className="absolute -top-1 -bottom-1 w-[2px] bg-red-500" style={{ left: pct(sale) }} title={`prodej ${kc(sale)}`} />
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[9.5px] text-[var(--text-faint)]">
        {segs.map(s => (
          <span key={s.key} className="inline-flex items-center gap-1"><span className={`w-2 h-2 rounded-sm ${s.cls}`} />{s.label} <span className="font-mono text-[var(--text-muted)]">{num(s.value)}</span></span>
        ))}
        {profit < 0 && <span className="inline-flex items-center gap-1"><span className="w-[2px] h-2.5 bg-red-500" />prodej {num(sale)} → prodělek <span className="font-mono text-red-500">{num(-profit)}</span></span>}
      </div>
    </div>
  );
}

function Metric({ title, value, sub, tone }: { title: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="min-w-0">
      <p className={label}>{title}</p>
      <p className={`font-mono text-[13px] ${tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'bad' ? 'text-red-500' : 'text-[var(--text-main)]'}`}>{value}</p>
      {sub && <p className="text-[9.5px] text-[var(--text-faint)] leading-snug">{sub}</p>}
    </div>
  );
}

function SuggestMetrics({ z }: { z: SuggestRow }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2.5 text-[10px]">
      <Metric title="Po opravě" value={z.prodej ? kc(z.prodej.stred) : '—'}
        sub={z.prodej ? `${z.prodej.pocet > 1 ? `${num(z.prodej.nizky)}–${num(z.prodej.vysoky)} · ` : ''}${plural(z.prodej.pocet, 'prodej', 'prodeje', 'prodejů')}${z.prodej.vlastni ? ` (${z.prodej.vlastni} tvé)` : ''}` : 'žádný prodej'} />
      <Metric title="Nefunkční" value={z.nakup ? kc(z.nakup.stred) : '—'}
        sub={z.nakup ? (z.nakup.zdroj === 'prodeje' ? plural(z.nakup.pocet, 'prodaný', 'prodané', 'prodaných') : `levnější čtvrtina z ${plural(z.nakup.pocet, 'nabídky', 'nabídek', 'nabídek')}`) : 'zatím bez ceny'} />
      <Metric title="Zisk / kus" value={z.zisk ? kc(z.zisk.stredni) : '—'} tone={z.zisk ? (z.zisk.stredni >= 0 ? 'good' : 'bad') : undefined}
        sub={z.zisk ? `opatrně ${kc(z.zisk.nizky)} · marže ${z.zisk.marzePct} %` : undefined} />
      <Metric title="Prodejnost" value={z.prodejnost ? `${z.prodejnost.prodano} z ${z.prodejnost.celkem}` : '—'}
        sub={z.prodejnost ? 'aukcí funkčních se prodalo' : 'zatím žádná skončená'} />
    </div>
  );
}

function BrandCard({ z, watched, saving, onWatch, onShow }: { z: SuggestRow & { rady: SuggestRow[] }; watched: boolean; saving: boolean; onWatch: () => void; onShow: () => void }) {
  const [open, setOpen] = useState(false);
  const v = SUGGEST[z.verdikt];
  return (
    <article className={`${card} relative overflow-hidden transition-colors hover:border-blue-500/40`}>
      <span className={`absolute inset-x-0 top-0 h-0.5 ${v.bar}`} aria-hidden />
      <div className="p-3 short:p-2.5 space-y-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-[14px] font-light tracking-[0.12em] uppercase text-[var(--text-main)]">{z.nazev}</h3>
          <span className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 border rounded-sm ${v.cls}`}>{v.label}</span>
          {z.verdikt !== 'MALO_DAT' && <span className="text-[9.5px] text-[var(--text-faint)]">{JISTOTA[z.jistota]}</span>}
          <span className="ml-auto">
            {watched
              ? <span className="text-[9.5px] uppercase tracking-widest text-amber-500 inline-flex items-center gap-1" title="Sledovaná značka: hledá se i na eBay"><Star className="w-3 h-3 fill-current" /> Sledováno</span>
              : <button type="button" onClick={onWatch} disabled={saving} className="h-7 px-2.5 border border-[var(--border-strong)] rounded-sm text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-amber-500 hover:border-amber-500/50 inline-flex items-center gap-1 disabled:opacity-50 touch-manipulation transition-colors" title="Přidat ke sledovaným značkám (hledá se i na eBay)">
                  {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Star className="w-3 h-3" />} Sledovat
                </button>}
          </span>
        </div>
        <SuggestMetrics z={z} />
        <MarginBar z={z} />
        <p className="text-[10px] text-[var(--text-faint)] leading-snug">{z.duvod}</p>
      </div>
      <div className="px-3 short:px-2.5 py-2 border-t border-[var(--border-color)] bg-[var(--bg-main)]/50 flex items-center justify-between gap-2 flex-wrap">
        <button type="button" onClick={onShow} className={linkBtn}>
          {z.nabidka.aktivni ? `${plural(z.nabidka.aktivni, 'kus', 'kusy', 'kusů')} v nabídce${z.nabidka.doporucene ? ` · ${z.nabidka.doporucene} doporuč.` : ''}` : 'teď nic v nabídce'}
          {z.nabidka.zaTyden != null && <span className="normal-case tracking-normal"> · ~{z.nabidka.zaTyden}/týden nových</span>} →
        </button>
        {z.rady.length > 0 && (
          <button type="button" onClick={() => setOpen(x => !x)} aria-expanded={open} className={linkBtn}>
            <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} /> Řady ({z.rady.length})
          </button>
        )}
      </div>
      {open && (
        <ul className="border-t border-[var(--border-color)] divide-y divide-[var(--border-color)]">
          {z.rady.map(r => (
            <li key={r.klic} className="px-3 short:px-2.5 py-2.5 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-semibold text-[var(--text-main)]">{r.nazev}</span>
                <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 border rounded-sm ${SUGGEST[r.verdikt].cls}`}>{SUGGEST[r.verdikt].label}</span>
              </div>
              <SuggestMetrics z={r} />
              <MarginBar z={r} />
              <p className="text-[9.5px] text-[var(--text-faint)] leading-snug">{r.duvod}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

// ── Nastavení ───────────────────────────────────────────────────────────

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
