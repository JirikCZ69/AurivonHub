'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Radar, Search, RefreshCw, Loader2, Gavel, ShoppingCart, ChevronDown, SlidersHorizontal, AlertTriangle, Star, X, Check, PackageCheck,
  History, Layers, Info, Filter,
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
const pct = (x: number) => `${Math.round(x * 100)} %`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Rozpětí v tisících: „4,5–7 tis." (pod tisícovkou celé koruny). */
const range = (lo: number, hi: number) => {
  if (hi < 1000) return `${num(lo)}–${num(hi)} Kč`;
  const t = (n: number) => (n / 1000).toLocaleString('cs-CZ', { maximumFractionDigits: n < 10_000 ? 1 : 0 });
  return `${t(lo)}–${t(hi)} tis.`;
};

/** „2 d 4 h" / „35 min" / „skončila". */
function endsIn(iso: string | null, now: number): { text: string; soon: boolean } | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return { text: 'skončila', soon: false };
  const min = Math.floor(ms / 60_000), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return { text: d >= 1 ? `${d} d ${h % 24} h` : h >= 1 ? `${h} h ${min % 60} min` : `${min} min`, soon: ms < 6 * 3600_000 };
}

const VERDIKT: Record<string, { label: string; hint: string; cls: string; dot: string; bar: string }> = {
  VYHODNE: { label: 'Výhodné', hint: 'Zbyde cílový zisk, při spodní ceně bez prodělku; u aukce dobrá šance na výhru',
    cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10', dot: 'bg-emerald-500', bar: 'bg-emerald-500' },
  NA_HRANE: { label: 'Na hraně', hint: 'Menší zisk, nízká šance na výhru nebo hrubý odhad — ověř',
    cls: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10', dot: 'bg-amber-500', bar: 'bg-amber-500' },
  NEVYHODNE: { label: 'Nevýhodné', hint: 'Po servisu, poplatcích a rezervě nezbyde cílový zisk',
    cls: 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/5', dot: 'bg-red-500', bar: 'bg-red-500/60' },
  NAD_LIMIT: { label: 'Nad limit', hint: 'Nákup až k tobě je nad nastaveným limitem',
    cls: 'text-violet-600 dark:text-violet-400 border-violet-500/30 bg-violet-500/5', dot: 'bg-violet-500', bar: 'bg-violet-500/60' },
  MALO_DAT: { label: 'Málo dat', hint: 'Málo srovnatelných prodejů pro odhad',
    cls: 'text-[var(--text-muted)] border-[var(--border-strong)]', dot: 'bg-gray-400', bar: 'bg-gray-400/50' },
  MIMO: { label: 'Mimo', hint: 'Díly, konvoluty, dámské, kapesní a nekompletní kusy',
    cls: 'text-[var(--text-faint)] border-[var(--border-color)]', dot: 'bg-gray-500', bar: 'bg-gray-500/40' },
};
const VERDIKT_TABS: { key: string; label: string; sum?: string[]; always?: boolean }[] = [
  { key: 'doporucene', label: 'Doporučené', sum: ['VYHODNE', 'NA_HRANE'], always: true },
  { key: 'VYHODNE', label: 'Výhodné' },
  { key: 'NA_HRANE', label: 'Na hraně' },
  { key: 'NEVYHODNE', label: 'Nevýhodné' },
  { key: 'NAD_LIMIT', label: 'Nad limit' },
  { key: 'MALO_DAT', label: 'Málo dat' },
  { key: 'MIMO', label: 'Mimo' },
  { key: 'vse', label: 'Vše', always: true },
];
const SORTS = [
  { key: 'zisk', label: 'Nejlepší' },
  { key: 'konec', label: 'Končí nejdřív' },
  { key: 'cena', label: 'Nejlevnější' },
  { key: 'nove', label: 'Nejnovější' },
  { key: 'jistota', label: 'Nejjistější' },
];

// ── Styly (stejný jazyk jako Timegrapher / Dashboard) ───────────────────

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)]';
const label = 'text-[9px] uppercase tracking-[0.18em] font-semibold text-[var(--text-faint)]';
const chip = (on: boolean) => `h-7 px-2.5 inline-flex items-center gap-1.5 text-[9.5px] uppercase tracking-widest font-semibold border whitespace-nowrap flex-shrink-0 transition-colors touch-manipulation ${
  on ? 'border-blue-500/60 bg-blue-600/15 text-blue-500 dark:text-blue-400' : 'border-[var(--border-strong)] text-[var(--text-faint)] hover:text-[var(--text-main)]'}`;
const select = 'h-7 px-2 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[10.5px] text-[var(--text-main)] focus:outline-none focus:border-blue-500';
const btn = 'h-8 px-3 border border-[var(--border-strong)] text-[10px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 inline-flex items-center gap-2 disabled:opacity-50 touch-manipulation transition-colors';
const iconBtn = 'h-8 w-8 flex items-center justify-center border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] touch-manipulation transition-colors';
const linkBtn = 'h-7 text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-faint)] hover:text-blue-400 inline-flex items-center gap-1 touch-manipulation transition-colors';
const popover = 'absolute z-40 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl shadow-black/40';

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
  const [moreOpen, setMoreOpen] = useState(false);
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
  const showCandidates = (patch: Partial<Filters>) => {
    setQInput(''); setView('kandidati'); setList(null); setF({ ...DEFAULT_FILTERS, ...patch });
    if (patch.znacka || patch.format || patch.zdroj) setMoreOpen(true); // ať je vidět, čím je výpis zúžený
  };
  const resetFilters = () => { setQInput(''); setF(p => ({ ...DEFAULT_FILTERS, verdikt: p.verdikt, sort: p.sort })); };

  const tabCount = (t: (typeof VERDIKT_TABS)[number]) => {
    const v = list?.verdikty ?? {};
    if (t.key === 'vse') return Object.values(v).reduce((a, b) => a + b, 0);
    return (t.sum ?? [t.key]).reduce((a, k) => a + (v[k] ?? 0), 0);
  };
  // Prázdné verdikty se neukazují — počty u ostatních zároveň říkají, kolik radar skryl.
  const verdictTabs = VERDIKT_TABS.filter(t => t.always || f.verdikt === t.key || (list ? tabCount(t) > 0 : false));
  const brands = useMemo(() => {
    const pref = status?.config.brands ?? [];
    const rest = (list?.znacky ?? []).map(z => z.znacka).filter(z => !pref.includes(z));
    return [...pref, ...rest];
  }, [status, list]);
  const notValued = status && Object.keys(status.verdikty).length > 0 && Object.keys(status.verdikty).every(k => k === 'NEOCENENO');
  const sourcesDown = status?.zdroje.filter(z => z.dostupne === false) ?? [];
  const secondary = [f.zdroj, f.format, f.znacka, view === 'prodane' ? f.stav : ''].filter(Boolean).length;
  const filtered = secondary > 0 || !!f.q;
  const busy = running || !!status?.busy;
  const recommendedEmpty = view === 'kandidati' && f.verdikt === 'doporucene' && list && list.items.length === 0 && !loading;

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 short:space-y-3 pb-16">
      {/* HLAVIČKA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 short:pb-2.5">
        <div className="min-w-0 flex items-center gap-x-3 gap-y-1.5 flex-wrap">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <Radar className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" aria-hidden /> Watch Radar
          </h1>
          <InfoTip label="O radaru">
            <p className="text-[var(--text-main)]">Nefunkční kusy a kusy bez uvedeného stavu z Aukra a eBay, oceněné po opravě.</p>
            <p>Sbírá sám každých 6 h, „Obnovit“ projde zdroje hned.</p>
            {status?.presnost.medianChybaPct != null && <p>Odhad konečné ceny aukcí: ±{status.presnost.medianChybaPct} % ({status.presnost.aukce} aukcí).</p>}
            {status && status.nakupy.koupeno > 0 && (
              <p>Koupeno přes radar: {status.nakupy.koupeno}{status.nakupy.medianChybaPct != null && <> · odhad prodeje ±{status.nakupy.medianChybaPct} % ({status.nakupy.prodano} prodaných)</>}.</p>
            )}
          </InfoTip>
          <Sources status={status} />
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button type="button" onClick={runNow} disabled={busy} className={btn} title="Projít Aukro a eBay hned">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <RefreshCw className="w-3.5 h-3.5 text-blue-400" aria-hidden />}
            {busy ? 'Sbírám…' : 'Obnovit'}
          </button>
          <button type="button" onClick={() => setSettingsOpen(o => !o)} aria-expanded={settingsOpen} aria-label="Nastavení radaru" title="Nastavení radaru"
            className={`${iconBtn} ${settingsOpen ? 'border-blue-500/60 bg-blue-600/15 text-blue-400' : ''}`}>
            <SlidersHorizontal className="w-4 h-4" aria-hidden />
          </button>
        </div>
      </div>

      {statusError && <p className="text-xs text-red-400" role="alert">{statusError}</p>}
      {sourcesDown.length > 0 && (
        <p className="flex items-center gap-2 text-[11px] text-amber-600 dark:text-amber-400 border border-amber-500/40 bg-amber-500/5 px-3 py-1.5"
          title={sourcesDown.map(z => z.chyba).filter(Boolean).join(' · ') || undefined} role="status">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
          {sourcesDown.map(z => (z.zdroj === 'AUKRO' ? 'Aukro' : 'eBay')).join(' a ')} {sourcesDown.length > 1 ? 'nejsou dostupné' : 'není dostupné'} — ukazuji poslední data
        </p>
      )}

      {settingsOpen && status && <SettingsPanel status={status} onSaved={s => { setStatus(s); setTimeout(() => load(0), 4000); }} onClose={() => setSettingsOpen(false)} />}

      {/* SOUHRN */}
      {status && <Summary status={status} onPick={showCandidates} />}

      {/* POHLED + FILTRY */}
      <section className={card}>
        <div className="flex border-b border-[var(--border-strong)] bg-[var(--bg-main)] overflow-x-auto no-scrollbar" role="tablist" aria-label="Pohled">
          {([
            ['kandidati', 'Ke koupi', ShoppingCart, status ? status.pocty.kandidati - (status.verdikty.MIMO ?? 0) : null],
            ['prodane', 'Prodané', History, status?.pocty.srovnani],
            ['znacky', 'Značky', Layers, null],
          ] as const).map(([v, lbl, Icon, n]) => (
            <button key={v} type="button" role="tab" onClick={() => switchView(v)} aria-selected={view === v}
              className={`flex-1 sm:flex-none px-3 sm:px-5 h-10 short:h-9 inline-flex items-center justify-center gap-2 text-[10px] uppercase tracking-[0.18em] font-semibold border-b-2 -mb-px whitespace-nowrap touch-manipulation transition-colors ${
                view === v ? 'border-blue-500 text-[var(--text-main)] bg-[var(--bg-card)]' : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
              <Icon className={`w-3.5 h-3.5 ${view === v ? 'text-blue-400' : ''}`} aria-hidden />
              {lbl}{n != null && <span className="font-mono text-[var(--text-faint)] tracking-normal">{num(n)}</span>}
            </button>
          ))}
        </div>

        {view !== 'znacky' && (
          <div className="p-2.5 sm:p-3 short:p-2 space-y-2">
            <div className="flex flex-col xl:flex-row xl:items-center gap-2">
              {view === 'kandidati' && (
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar min-w-0 xl:flex-1" role="group" aria-label="Verdikt">
                  {verdictTabs.map(t => (
                    <button key={t.key} type="button" onClick={() => set({ verdikt: t.key })} aria-pressed={f.verdikt === t.key} className={chip(f.verdikt === t.key)}
                      title={VERDIKT[t.key]?.hint ?? (t.key === 'doporucene' ? 'Výhodné a na hraně' : undefined)}>
                      {VERDIKT[t.key] && <span className={`w-1.5 h-1.5 rounded-full ${VERDIKT[t.key].dot}`} aria-hidden />}
                      {t.label}{list && <span className="font-mono opacity-70 tracking-normal">{num(tabCount(t))}</span>}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1.5 min-w-0 flex-1 xl:flex-none">
                <div className="relative flex-1 min-w-0 xl:w-56 xl:flex-none">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
                  <input type="search" value={qInput} onChange={e => setQInput(e.target.value)} placeholder="Hledat (Sport, 7009, Hulk…)" aria-label="Hledat v názvu"
                    className="w-full pl-8 pr-2 h-7 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11px] focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder:text-[var(--text-faint)]" />
                </div>
                {view === 'kandidati' && (
                  <select value={f.sort} onChange={e => set({ sort: e.target.value })} aria-label="Řazení" className={`${select} flex-shrink-0`}>
                    {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                )}
                <button type="button" onClick={() => setMoreOpen(o => !o)} aria-expanded={moreOpen} className={chip(moreOpen || secondary > 0)} title="Zdroj, formát, značka">
                  <Filter className="w-3 h-3" aria-hidden /> Filtry{secondary > 0 && <span className="font-mono tracking-normal">{secondary}</span>}
                </button>
                {filtered && (
                  <button type="button" onClick={resetFilters} aria-label="Zrušit filtry" title="Zrušit filtry" className={`${chip(false)} !px-1.5`}>
                    <X className="w-3.5 h-3.5" aria-hidden />
                  </button>
                )}
              </div>
            </div>

            {moreOpen && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2 border-t border-[var(--border-color)]">
                <Segmented label="Zdroj" value={f.zdroj} onChange={v => set({ zdroj: v })} options={[['', 'Vše'], ['AUKRO', 'Aukro'], ['EBAY', 'eBay']]} />
                <Segmented label="Formát" value={f.format} onChange={v => set({ format: v })} options={[['', 'Vše'], ['AUKCE', 'Aukce'], ['KUP_TED', 'Kup teď']]} />
                {view === 'prodane' && (
                  <Segmented label="Stav" value={f.stav} onChange={v => set({ stav: v })} options={[['', 'Vše'], ['funkcni', 'Funkční'], ['nefunkcni', 'Nefunkční'], ['neuveden', 'Neuveden']]} />
                )}
                <select value={f.znacka} onChange={e => set({ znacka: e.target.value })} aria-label="Značka" className={select}>
                  <option value="">Všechny značky</option>
                  {brands.map(b => {
                    const n = list?.znacky.find(z => z.znacka === b)?.pocet;
                    return <option key={b} value={b}>{status?.config.brands.includes(b) ? '★ ' : ''}{brandName(b)}{n != null ? ` (${n})` : ''}</option>;
                  })}
                </select>
              </div>
            )}
          </div>
        )}
      </section>

      {view === 'znacky' && status && <BrandsView status={status} onStatus={setStatus} onShowBrand={b => showCandidates({ verdikt: 'vse', znacka: b })} />}

      {/* VÝPIS */}
      {view !== 'znacky' && <>
        {notValued && view === 'kandidati' && <Empty>Nabídky zatím nejsou oceněné — proběhne to při nejbližším běhu.</Empty>}
        {listError && <p className="text-xs text-red-400" role="alert">{listError}</p>}
        {!list && loading && <p className="text-[11px] text-[var(--text-faint)] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> Načítám…</p>}

        {recommendedEmpty && !notValued && (
          <Empty>
            Teď nic doporučeného — radar hlídá dál.
            {tabCount({ key: 'vse', label: '' }) > 0 && (
              <button type="button" onClick={() => set({ verdikt: 'vse' })} className="ml-2 text-blue-500 dark:text-blue-400 hover:underline">
                Zobrazit vše ({num(tabCount({ key: 'vse', label: '' }))})
              </button>
            )}
          </Empty>
        )}
        {list && list.items.length === 0 && !loading && !recommendedEmpty && (
          <Empty>{view === 'kandidati' ? 'Nic neodpovídá filtrům.' : 'Zatím žádné prodané kusy.'}</Empty>
        )}
        {list && list.items.length > 0 && (
          <>
            <p className={label} title={status && view === 'kandidati' ? `Limit nákupu až k tobě ${kc(status.config.limitCzk)}` : undefined}>
              {num(list.total)} {view === 'kandidati' ? 'nabídek' : 'prodaných kusů'}
            </p>
            <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 auto-rows-fr gap-3 short:gap-2 transition-opacity ${loading ? 'opacity-60' : ''}`}>
              {list.items.map(it => (view === 'kandidati'
                ? <CandidateCard key={it.id} it={it} now={now} assume={status?.predpoklady ?? null} />
                : <SoldCard key={it.id} it={it} />))}
            </div>
            {list.items.length < list.total && (
              <div className="flex justify-center">
                <button type="button" onClick={() => load(list.page + 1)} disabled={loading} className={btn}>
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden />} Načíst další ({num(list.total - list.items.length)})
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

function Sources({ status }: { status: Status | null }) {
  if (!status) return <span className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]">Načítám…</span>;
  return (
    <span className="flex items-center gap-3 text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]">
      {status.zdroje.map(z => (
        <span key={z.zdroj} className="inline-flex items-center gap-1.5"
          title={z.chyba ?? (z.pruchod_nalezeno != null ? `Poslední průchod: ${z.pruchod_nalezeno} nabídek` : 'Poslední průchod')}>
          <span className={`w-1.5 h-1.5 rounded-full ${z.dostupne === false ? 'bg-amber-500' : z.dostupne ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden />
          {z.zdroj === 'AUKRO' ? 'Aukro' : 'eBay'} <span className="font-mono normal-case tracking-normal">{z.posledni_pruchod ? time(z.posledni_pruchod) : '—'}</span>
        </span>
      ))}
    </span>
  );
}

/** Tři čísla na jednom pruhu; klik vyfiltruje výpis. */
function Summary({ status, onPick }: { status: Status; onPick: (p: Partial<Filters>) => void }) {
  const v = status.verdikty;
  const rec = (v.VYHODNE ?? 0) + (v.NA_HRANE ?? 0);
  const best = status.nejlepsi;
  const cells: { title: string; value: string; sub?: string; tone: string; tip?: string; onClick?: () => void }[] = [
    { title: 'Doporučené', value: num(rec), tone: rec ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-faint)]',
      tip: `${v.VYHODNE ?? 0} výhodných, ${v.NA_HRANE ?? 0} na hraně`, onClick: () => onPick({ verdikt: 'doporucene' }) },
    { title: 'Nejlepší zisk', value: best ? kc(best.zisk) : '—', sub: best?.model ?? undefined,
      tone: !best ? 'text-[var(--text-faint)]' : best.zisk >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400',
      onClick: best ? () => onPick({ verdikt: 'doporucene', sort: 'zisk' }) : undefined },
    { title: 'Končí do 24 h', value: num(status.koncibrzy), tone: status.koncibrzy ? 'text-[var(--text-main)]' : 'text-[var(--text-faint)]',
      tip: 'Doporučené aukce', onClick: () => onPick({ verdikt: 'doporucene', format: 'AUKCE', sort: 'konec' }) },
  ];
  return (
    <div className={`${card} grid grid-cols-3 divide-x divide-[var(--border-color)]`}>
      {cells.map(c => {
        const body = (
          <>
            <span className={`${label} block truncate`}>{c.title}</span>
            <span className={`block mt-1 font-mono text-base sm:text-xl short:text-base leading-tight truncate ${c.tone}`}>{c.value}</span>
            {c.sub && <span className="block text-[9.5px] text-[var(--text-faint)] truncate">{c.sub}</span>}
          </>
        );
        const cls = 'px-3 sm:px-4 py-2.5 short:py-2 text-left min-w-0';
        return c.onClick
          ? <button key={c.title} type="button" onClick={c.onClick} title={c.tip} className={`${cls} hover:bg-[var(--bg-main)] transition-colors touch-manipulation`}>{body}</button>
          : <div key={c.title} className={cls} title={c.tip}>{body}</div>;
      })}
    </div>
  );
}

// ── Drobné části ────────────────────────────────────────────────────────

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] text-[var(--text-faint)] border border-dashed border-[var(--border-strong)] px-4 py-5 text-center">{children}</p>;
}

/** ⓘ — nápověda na klepnutí (na telefonu nejde najet myší), zavře ji Esc nebo klik mimo. */
function InfoTip({ label: aria, children, align = 'left' }: { label: string; children: React.ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={aria}
        className={`w-6 h-6 inline-flex items-center justify-center touch-manipulation transition-colors ${open ? 'text-blue-400' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
        <Info className="w-3.5 h-3.5" aria-hidden />
      </button>
      {open && (
        <div role="note" className={`${popover} top-full mt-1 ${align === 'right' ? 'right-0' : 'left-0'} w-72 max-w-[calc(100vw-2rem)] p-3 text-[11px] leading-relaxed text-[var(--text-muted)] space-y-1.5`}>
          {children}
        </div>
      )}
    </div>
  );
}

function Segmented({ value, onChange, options, label: name }: { value: string; onChange: (v: string) => void; options: [string, string][]; label: string }) {
  return (
    <div className="inline-flex items-center gap-2" role="group" aria-label={name}>
      <span className={label}>{name}</span>
      <div className="flex">
        {options.map(([v, l]) => (
          <button key={v || 'all'} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
            className={`h-7 px-2.5 text-[9.5px] uppercase tracking-widest font-semibold border -ml-px first:ml-0 touch-manipulation transition-colors ${
              value === v ? 'border-blue-500/60 bg-blue-600/15 text-blue-500 dark:text-blue-400 relative z-10' : 'border-[var(--border-strong)] text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function SourceBadge({ zdroj }: { zdroj: string }) {
  return (
    <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1 py-px border bg-black/70 backdrop-blur-sm ${
      zdroj === 'AUKRO' ? 'text-orange-400 border-orange-500/50' : 'text-sky-400 border-sky-500/50'}`}>
      {zdroj === 'AUKRO' ? 'Aukro' : 'eBay'}
    </span>
  );
}

function Photo({ it, big }: { it: RadarItem; big?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <a href={it.url} target="_blank" rel="noreferrer noopener" aria-label={`Otevřít inzerát na ${it.zdroj === 'AUKRO' ? 'Aukru' : 'eBay'}`}
      className={`relative flex-shrink-0 bg-[var(--bg-main)] border border-[var(--border-color)] overflow-hidden group/photo ${big ? 'w-20 h-20 sm:w-24 sm:h-24 short:w-[4.5rem] short:h-[4.5rem]' : 'w-16 h-16'}`}>
      {it.foto && !broken
        // Cizí CDN (Aukro / eBay): bez Referer, ať se nikam neposílá adresa Hubu.
        ? <img src={it.foto} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="w-full h-full object-cover transition-transform duration-300 group-hover/photo:scale-105" />
        : <span className="w-full h-full flex items-center justify-center text-[var(--text-faint)]"><Radar className="w-5 h-5" aria-hidden /></span>}
      <span className="absolute left-1 bottom-1 leading-none"><SourceBadge zdroj={it.zdroj} /></span>
    </a>
  );
}

/** Formát a čas v jednom řádku: ikona kladívka / košíku, zbývá, přihazující. */
function Meta({ it, now }: { it: RadarItem; now: number }) {
  const auction = it.format !== 'KUP_TED';
  const end = auction ? endsIn(it.konec, now) : null;
  return (
    <p className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] whitespace-nowrap overflow-hidden">
      {auction ? <Gavel className="w-3 h-3 flex-shrink-0" aria-label="Aukce" /> : <ShoppingCart className="w-3 h-3 flex-shrink-0" aria-label="Kup teď" />}
      {auction
        ? <span className={end?.soon ? 'text-red-500 dark:text-red-400 font-semibold' : ''} title={end && end.text !== 'skončila' ? 'Do konce aukce' : undefined}>{end?.text ?? 'aukce'}</span>
        : <span>Kup teď</span>}
      {it.format === 'AUKCE_KUP_TED' && <span className="text-[var(--text-faint)]">· i Kup teď</span>}
      {auction && it.prihazujici != null && <span className="text-[var(--text-faint)]">· {it.prihazujici} přihaz.</span>}
      {it.nove && <span className="text-[8.5px] font-bold uppercase tracking-widest text-blue-500 dark:text-blue-400">· nové</span>}
    </p>
  );
}

/**
 * Co ověřit (jeden žlutý řádek na kartě) a stav kontrol (do Výpočtu).
 * Kontrola fotek nikdy netvrdí „kompletní" — AI malou chybějící korunku často nevidí.
 */
function checks(it: RadarItem) {
  const warn: string[] = [];
  const tip: string[] = [];
  if (it.chybi) {
    warn.push(`popis: „${it.chybi.veta}“`);
    tip.push(it.chybi.jiste ? 'Prodejce v popisu píše, že díl chybí.' : 'Slovo je ve výčtu klíčových slov — nemusí platit, ověř na fotkách.');
  }
  const f = it.fotoAi;
  if (f?.chybi.length) { warn.push(`fotky: chybí ${f.chybi.join(', ')}`); if (f.pozn) tip.push(f.pozn); }
  if (it.stav_kod === 'NEZNAMY') { warn.push('stav neuveden'); tip.push('Prodejce neuvedl, jestli hodinky jdou.'); }
  const popis = it.chybi ? (it.chybi.jiste ? 'píše, že díl chybí' : 'zmiňuje chybějící díl (výčet slov)') : it.popisCten ? 'bez zmínky o chybějícím dílu' : 'nečten';
  const fotky = !f ? 'nekontrolovány — úplnost ověř sám'
    : f.chyba ? 'kontrola AI selhala — ověř sám'
      : f.chybi.length ? `AI: chybí ${f.chybi.join(', ')}`
        : 'AI nic chybějícího neviděla · korunku ověř sám';
  return { warn, tip: tip.join(' '), popis, fotky };
}

function Row({ label: l, value, strong, muted, title }: { label: string; value: string; strong?: boolean; muted?: boolean; title?: string }) {
  return (
    <div title={title} className={`flex justify-between gap-3 ${strong ? 'font-semibold text-[var(--text-main)] border-t border-[var(--border-color)] pt-1 mt-1' : muted ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}>
      <span className="min-w-0">{l}</span><span className="font-mono whitespace-nowrap">{value}</span>
    </div>
  );
}

function Cell({ title, children, sub, tip, big, text }: { title: string; children: React.ReactNode; sub?: React.ReactNode; tip?: string; big?: boolean; text?: boolean }) {
  return (
    <div className="px-3 short:px-2.5 py-2 short:py-1.5 min-w-0" title={tip}>
      <p className={`${label} truncate`}>{title}</p>
      <div className={`${text ? 'text-[11px] leading-snug line-clamp-2' : `font-mono truncate ${big ? 'text-[15px] short:text-[14px] font-medium' : 'text-[12px]'}`} text-[var(--text-main)]`}>{children}</div>
      {!text && <div className="text-[9.5px] text-[var(--text-faint)] truncate min-h-[13px]">{sub}</div>}
    </div>
  );
}

function Confidence({ value }: { value: number }) {
  const tone = value >= 60 ? 'bg-emerald-500' : value >= 35 ? 'bg-amber-500' : 'bg-gray-400';
  const t = `Jistota odhadu ${value} % (shoda modelu, množství a druh dat)`;
  return (
    <span className="w-10 h-1 bg-[var(--border-strong)] rounded-full overflow-hidden flex-shrink-0" title={t} role="meter" aria-label={t} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, value)}%` }} />
    </span>
  );
}

function VerdictTag({ verdikt, title }: { verdikt: string; title?: string | null }) {
  const v = VERDIKT[verdikt] ?? VERDIKT.MALO_DAT;
  return <span title={title ? cap(title) : v.hint} className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 border whitespace-nowrap ${v.cls}`}>{v.label}</span>;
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
  const orig = it.cena_puvodni != null ? `${it.cena_puvodni.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${it.mena === 'EUR' ? '€' : it.mena}` : undefined;
  const noBid = auction && o?.maxPrihoz != null && o.maxPrihoz <= priceNow;
  const c = checks(it);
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

  // Jedno hlavní číslo: aukce = max. příhoz (+ šance), Kup teď = obvyklý zisk.
  const tipMax = 'Nejvyšší příhoz, při kterém zbyde cílový zisk a ani při spodní ceně se neprodělá. Šance = kolik podobných aukcí skončilo za tolik nebo míň.';
  const priceCell = <Cell title={auction ? 'Teď' : 'Cena'} sub={orig}>{kc(priceNow)}</Cell>;

  return (
    <article ref={ref} className={`${card} relative h-full flex flex-col transition-colors hover:border-blue-500/40 ${panel ? 'z-30 border-blue-500/50' : ''}`}>
      <span className={`absolute inset-x-0 top-0 h-0.5 ${v?.bar ?? 'bg-transparent'}`} aria-hidden />

      <div className="p-3 short:p-2.5 flex gap-3 flex-1 min-w-0">
        <Photo it={it} big />
        <div className="min-w-0 flex-1 flex flex-col gap-1">
          <a href={it.url} target="_blank" rel="noreferrer noopener" title={it.nazev}
            className={`text-[12px] leading-snug font-semibold text-[var(--text-main)] hover:text-blue-400 ${it.model ? 'truncate' : 'line-clamp-2'}`}>
            {it.model ?? it.nazev}
          </a>
          {it.model && <p className="text-[10.5px] leading-snug text-[var(--text-muted)] line-clamp-2" title={it.nazev}>{it.nazev}</p>}
          <Meta it={it} now={now} />
          {c.warn.length > 0 && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400 flex items-start gap-1 leading-snug" title={c.tip || undefined}>
              <AlertTriangle className="w-3 h-3 mt-px flex-shrink-0" aria-hidden />
              <span className="line-clamp-2">Ověř: {c.warn.join(' · ')}</span>
            </p>
          )}
        </div>
      </div>

      {/* Čísla: hlavní · cena · po opravě (bez ocenění jen cena a důvod) */}
      <div className={`grid border-t border-[var(--border-color)] bg-[var(--bg-main)]/50 divide-x divide-[var(--border-color)] ${o?.prodej ? 'grid-cols-[1.25fr_1fr_1fr]' : 'grid-cols-[1fr_2.25fr]'}`}>
        {o?.prodej ? (
          <>
            {auction && o.maxPrihoz != null ? (
              <Cell big title="Přihoď max" tip={tipMax}
                sub={noBid ? (o.maxPrihoz > 0 ? `max ${kc(o.maxPrihoz)}` : 'nezbývá prostor') : o.sance != null ? `šance ${pct(o.sance)}` : 'šance neznámá'}>
                <span className={noBid ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>{noBid ? 'Nepřihazovat' : kc(o.maxPrihoz)}</span>
              </Cell>
            ) : (
              <Cell big title="Zisk" tip={o.ziskNizky != null ? `Opatrně ${kc(o.ziskNizky)}` : undefined}>
                <span className={o.ziskStredni == null ? '' : o.ziskStredni >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}>{kc(o.ziskStredni)}</span>
              </Cell>
            )}
            {priceCell}
            <Cell title="Po opravě" sub={range(o.prodej.nizky, o.prodej.vysoky)} tip="Obvyklá prodejní cena po opravě (rozpětí pod ní)">{kc(o.prodej.stred)}</Cell>
          </>
        ) : (
          <>
            {priceCell}
            <Cell text title={o ? 'Proč bez odhadu' : 'Ocenění'}>
              <span className="text-[var(--text-muted)]" title={o?.duvod ?? undefined}>{o?.duvod ? cap(o.duvod) : 'Zatím neoceněno'}</span>
            </Cell>
          </>
        )}
      </div>

      <div className="px-3 short:px-2.5 py-1.5 border-t border-[var(--border-color)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {o && <VerdictTag verdikt={o.verdikt} title={o.duvod} />}
          {o && o.jistota > 0 && <Confidence value={o.jistota} />}
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          {o?.prodej && (
            <button type="button" onClick={() => setPanel(p => (p === 'calc' ? null : 'calc'))} aria-expanded={open} className={`${linkBtn} ${open ? 'text-blue-400' : ''}`}>
              Výpočet <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
            </button>
          )}
          <Bought it={it} open={panel === 'buy'} onOpen={x => setPanel(x ? 'buy' : null)}
            suggested={auction ? priceNow + (o?.nakup.postovne ?? 0) + (o?.nakup.poplatek ?? 0) : (o?.nakup.celkem ?? priceNow)} />
        </div>
      </div>

      {open && o?.prodej && (
        <div role="dialog" aria-label="Výpočet zisku"
          className="absolute left-[-1px] right-[-1px] top-[calc(100%-1px)] z-30 bg-[var(--bg-card)] border border-blue-500/50 border-t-[var(--border-color)] shadow-2xl shadow-black/50 px-3 py-2.5 text-[10.5px] space-y-0.5 max-h-[70vh] overflow-y-auto">
          {o.duvod && <p className="text-[var(--text-main)] leading-snug pb-1.5">{cap(o.duvod)}</p>}
          <Row label={auction ? (o.konecnaZnama ? 'Zboží (odhad konečné ceny)' : 'Zboží (zatím příhoz)') : 'Zboží'} value={kc(o.nakup.zbozi)} />
          {o.nakup.postovne != null && <Row label="Poštovné" value={kc(o.nakup.postovne)} />}
          {o.nakup.poplatek > 0 && <Row label="Aukro služby (odhad)" value={kc(o.nakup.poplatek)} />}
          {o.nakup.dph > 0 && <Row label="DPH při dovozu 21 %" value={kc(o.nakup.dph)} />}
          <Row label="Nákup až k tobě" value={kc(o.nakup.celkem)} strong />
          <div className="h-1.5" />
          <Row label="Prodej po opravě" value={kc(o.prodej.stred)} />
          {assume && <Row label={`Servis + rezerva ${assume.rezervaPct} % + poplatky ${assume.poplatkyPct} %`} title={`Servis ${kc(assume.servis)}`}
            value={`−${kc(Math.round(assume.servis + o.prodej.stred * (assume.rezervaPct + assume.poplatkyPct) / 100))}`} />}
          <Row label="Nákup" value={`−${kc(o.nakup.celkem)}`} />
          <Row label="Zisk" value={o.ziskStredni != null ? kc(o.ziskStredni) : 'podle konečné ceny'} strong />
          <Row label={`Opatrně (prodej za ${kc(o.prodej.nizky)})`} value={o.ziskNizky != null ? kc(o.ziskNizky) : '—'} muted />
          {auction && o.maxPrihoz != null && (
            <Row label={`Max. příhoz${assume ? ` (cíl ${kc(assume.cilZisk)})` : ''}`} value={kc(o.maxPrihoz)} muted title={tipMax} />
          )}
          <dl className="pt-2 mt-1.5 border-t border-[var(--border-color)] grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-faint)]">
            <dt>Cena z</dt><dd className="text-[var(--text-muted)]">{o.prodej.zdroj}</dd>
            {it.prodejce && <>
              <dt>Prodejce</dt>
              <dd className="text-[var(--text-muted)]">
                {it.prodejce}
                {it.prodejce_hodnoceni != null && ` · ${it.prodejce_hodnoceni.toLocaleString('cs-CZ')} hodn.`}
                {it.prodejce_pozitivni != null && ` · ${(it.prodejce_pozitivni > 1 ? it.prodejce_pozitivni : it.prodejce_pozitivni * 100).toFixed(1)} % kladných`}
                {it.zeme && ` · ${it.zeme}`}
              </dd>
            </>}
            <dt>Popis</dt><dd className="text-[var(--text-muted)]">{c.popis}</dd>
            <dt>Fotky</dt><dd className="text-[var(--text-muted)]" title={it.fotoAi?.chyba ?? it.fotoAi?.pozn ?? undefined}>{c.fotky}</dd>
            {o.kdy && <><dt>Oceněno</dt><dd className="text-[var(--text-muted)] font-mono">{time(o.kdy)}</dd></>}
          </dl>
        </div>
      )}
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
    <Link href={`/orders/${zakazka}`} className="h-7 text-[9.5px] uppercase tracking-widest font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1">
      <Check className="w-3 h-3" aria-hidden /> Koupeno #{zakazka}
    </Link>
  );
  const toggle = (
    <button type="button" onClick={() => { if (open) { onOpen(false); return; } setCena(String(Math.round(suggested))); setErr(''); onOpen(true); }} aria-expanded={open}
      title="Založí Flip zakázku s nákupní cenou a odkazem na inzerát"
      className={`h-7 px-2.5 border text-[9.5px] uppercase tracking-widest font-semibold inline-flex items-center gap-1.5 touch-manipulation transition-colors ${
        open ? 'border-emerald-500/60 text-emerald-500' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-emerald-500 hover:border-emerald-500/50'}`}>
      <PackageCheck className="w-3 h-3" aria-hidden /> Koupil jsem
    </button>
  );
  if (!open) return toggle;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(cena.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) { setErr('Zadej cenu v Kč (do 1 000 000).'); return; }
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
    <>
      {toggle}
      <form onSubmit={submit} onKeyDown={e => { if (e.key === 'Escape') onOpen(false); }}
        className="absolute left-[-1px] right-[-1px] top-[calc(100%-1px)] z-30 bg-[var(--bg-card)] border border-emerald-500/50 shadow-2xl shadow-black/50 px-3 py-2.5 space-y-1.5">
        <label className={`${label} block`} htmlFor={`koupeno-${it.id}`}>Zaplaceno vč. poštovného (Kč)</label>
        <div className="flex gap-1.5">
          <input id={`koupeno-${it.id}`} type="text" inputMode="numeric" value={cena} onChange={e => setCena(e.target.value)} autoFocus
            className="h-8 px-2.5 w-28 min-w-0 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] focus:outline-none focus:border-blue-500 text-[var(--text-main)] font-mono" />
          <button type="submit" disabled={busy} className={btn} title="Založí Flip zakázku ve stavu Přijato s touto nákupní cenou a odkazem na inzerát">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <PackageCheck className="w-3.5 h-3.5 text-emerald-500" aria-hidden />} Založit flip
          </button>
        </div>
        {err && <p className="text-[10.5px] text-red-400" role="alert">{err}</p>}
      </form>
    </>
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
      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`text-[8.5px] font-bold uppercase tracking-widest px-1.5 py-0.5 border flex-shrink-0 ${working ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40' : 'text-[var(--text-muted)] border-[var(--border-strong)]'}`}>
            {working ? 'Funkční' : unknown ? 'Stav neuveden' : 'Nefunkční'}
          </span>
          {it.model && <span className="text-[11px] font-semibold text-[var(--text-main)] truncate">{it.model}</span>}
        </div>
        <a href={it.url} target="_blank" rel="noreferrer noopener" className="block text-[10.5px] leading-snug text-[var(--text-muted)] hover:text-blue-400 line-clamp-2" title={it.nazev}>{it.nazev}</a>
        <div className="mt-auto flex items-baseline justify-between gap-2">
          <span className="font-mono text-[13px] text-[var(--text-main)]">{kc(it.konecna_cena_czk)}</span>
          <span className="text-[9.5px] text-[var(--text-faint)] font-mono">{date(it.uzavreno_kdy)}{it.format !== 'KUP_TED' && it.prihazujici != null && ` · ${it.prihazujici} přihaz.`}</span>
        </div>
      </div>
    </article>
  );
}

// ── Navržené značky ─────────────────────────────────────────────────────

const SUGGEST: Record<SuggestVerdikt, { label: string; cls: string; bar: string }> = {
  NAVRH: { label: 'Vyplatí se', cls: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10', bar: 'bg-emerald-500' },
  SLIBNE: { label: 'Slibné', cls: 'text-teal-600 dark:text-teal-400 border-teal-500/40 bg-teal-500/5', bar: 'bg-teal-500' },
  TENKE: { label: 'Malá marže', cls: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10', bar: 'bg-amber-500' },
  NEVYPLATI: { label: 'Nevyplatí se', cls: 'text-red-600 dark:text-red-400 border-red-500/30 bg-red-500/5', bar: 'bg-red-500/60' },
  MALO_DAT: { label: 'Málo dat', cls: 'text-[var(--text-muted)] border-[var(--border-strong)]', bar: 'bg-gray-400/50' },
};
const JISTOTA = { dobra: 'dost dat', stredni: 'středně dat', nizka: 'málo dat' } as const;

/**
 * Důvod bez první části: ta jen opakuje čísla z dlaždic („po opravě obvykle … → zisk …").
 * Zbude to, co čísla neřeknou (pomalý prodej, limit, málo dat). Celý důvod je v bublině štítku.
 */
function brandNote(z: SuggestRow): string {
  if (z.verdikt === 'MALO_DAT' || !z.zisk) return z.duvod;
  const rest = z.duvod.replace(/\.$/, '').split('; ').slice(1).join(' · ');
  return rest ? cap(rest) : '';
}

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
    if (brands.length > 20) { setSaveErr('Sledovat jde nejvýš 20 značek — nějakou odeber v nastavení.'); return; }
    setSaving(b); setSaveErr('');
    try {
      const r = await fetch('/api/radar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'config', brands }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Uložení selhalo');
      onStatus(d);
    } catch (e) { setSaveErr(e instanceof Error ? e.message : 'Uložení selhalo'); }
    finally { setSaving(null); }
  };

  if (err) return <p className="text-xs text-red-400" role="alert">{err}</p>;
  if (!data) return <p className="text-[11px] text-[var(--text-faint)] flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> Počítám…</p>;

  const watched = status.config.brands;
  const main = data.znacky.filter(z => z.verdikt !== 'MALO_DAT' || watched.includes(z.znacka));
  const thin = data.znacky.filter(z => z.verdikt === 'MALO_DAT' && !watched.includes(z.znacka));
  const a = data.predpoklady;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
        <span>Které značky se vyplatí koupit nefunkční a prodat po opravě</span>
        <InfoTip label="Jak se to počítá">
          <p><b className="text-[var(--text-main)]">Po opravě</b> = prodané funkční kusy na Aukru a tvé flipy.</p>
          <p><b className="text-[var(--text-main)]">Nefunkční</b> = prodané nefunkční kusy (+ poštovné{data.postovne != null ? ` ~${kc(data.postovne)}` : ''} a poplatek Aukra), jinak levnější čtvrtina dnešních nabídek Kup teď.</p>
          <p><b className="text-[var(--text-main)]">Náklady</b> = servis {kc(a.servis)} + poplatky {a.poplatkyPct} % + rezerva {a.rezervaPct} %.</p>
          {data.sbiraOd && <p>Radar sbírá od {date(data.sbiraOd)} — čím déle běží, tím přesnější to je.</p>}
        </InfoTip>
      </div>
      {saveErr && <p className="text-xs text-red-400" role="alert">{saveErr}</p>}
      {main.length === 0 && <Empty>Zatím žádná značka nemá dost dat.</Empty>}
      <div className="grid grid-cols-1 lg:grid-cols-2 items-start gap-3 short:gap-2">
        {main.map(z => <BrandCard key={z.klic} z={z} watched={watched.includes(z.znacka)} saving={saving === z.znacka} onWatch={() => watch(z.znacka)} onShow={() => onShowBrand(z.znacka)} />)}
      </div>
      {thin.length > 0 && (
        <div className={card}>
          <button type="button" onClick={() => setShowThin(x => !x)} aria-expanded={showThin}
            className="w-full px-3 h-9 flex items-center justify-between text-[10px] uppercase tracking-widest font-semibold text-[var(--text-faint)] hover:text-[var(--text-main)] touch-manipulation">
            <span>Málo dat <span className="font-mono tracking-normal">{thin.length}</span></span><ChevronDown className={`w-3.5 h-3.5 transition-transform ${showThin ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {showThin && (
            <ul className="border-t border-[var(--border-color)] divide-y divide-[var(--border-color)]">
              {thin.map(z => (
                <li key={z.klic} className="px-3 py-1.5 flex items-center gap-3 text-[10.5px] min-w-0">
                  <button type="button" onClick={() => onShowBrand(z.znacka)} className="font-semibold text-[var(--text-main)] hover:text-blue-400 text-left w-28 sm:w-36 flex-shrink-0 truncate">{z.nazev}</button>
                  <span className="text-[var(--text-faint)] truncate flex-1 min-w-0" title={z.duvod}>{z.duvod.replace(/^Zatím málo dat: /, '')}</span>
                  {z.nabidka.aktivni > 0 && <span className="text-[var(--text-muted)] whitespace-nowrap font-mono">{num(z.nabidka.aktivni)} v nabídce</span>}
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
  const w = (x: number) => `${Math.max(0, (x / total) * 100)}%`;
  const segs = [
    { key: 'nakup', label: 'nákup', value: buy, cls: 'bg-slate-400 dark:bg-slate-500' },
    { key: 'naklady', label: 'servis + poplatky', value: costs, cls: 'bg-amber-500/80' },
    ...(profit > 0 ? [{ key: 'zisk', label: 'zisk', value: profit, cls: 'bg-emerald-500' }] : []),
  ].filter(s => s.value > 0);
  const text = `Z prodeje ${kc(sale)}: nákup ${kc(buy)}, servis a poplatky ${kc(costs)}, ${profit >= 0 ? `zisk ${kc(profit)}` : `prodělek ${kc(-profit)}`}`;
  return (
    <div className="relative h-1.5" role="img" aria-label={text} title={text}>
      <div className="absolute inset-0 flex gap-[2px]">
        {segs.map(s => <span key={s.key} style={{ width: w(s.value) }} className={`h-full first:rounded-l-full last:rounded-r-full ${s.cls}`} />)}
      </div>
      {profit < 0 && <span className="absolute -top-1 -bottom-1 w-[2px] bg-red-500" style={{ left: w(sale) }} />}
    </div>
  );
}

function Metric({ title, value, sub, tone, tip }: { title: string; value: string; sub?: string; tone?: 'good' | 'bad'; tip?: string }) {
  return (
    <div className="min-w-0" title={tip}>
      <p className={`${label} truncate`}>{title}</p>
      <p className={`font-mono text-[13px] truncate ${tone === 'good' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'bad' ? 'text-red-500' : 'text-[var(--text-main)]'}`}>{value}</p>
      <p className="text-[9.5px] text-[var(--text-faint)] truncate min-h-[13px]">{sub}</p>
    </div>
  );
}

function SuggestMetrics({ z }: { z: SuggestRow }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2">
      <Metric title="Zisk / kus" value={z.zisk ? kc(z.zisk.stredni) : '—'} tone={z.zisk ? (z.zisk.stredni >= 0 ? 'good' : 'bad') : undefined}
        sub={z.zisk ? `marže ${z.zisk.marzePct} %` : undefined} tip={z.zisk ? `Opatrně ${kc(z.zisk.nizky)}` : undefined} />
      <Metric title="Po opravě" value={z.prodej ? kc(z.prodej.stred) : '—'}
        sub={z.prodej ? `${plural(z.prodej.pocet, 'prodej', 'prodeje', 'prodejů')}${z.prodej.vlastni ? ` (${z.prodej.vlastni} tvé)` : ''}` : undefined}
        tip={z.prodej && z.prodej.pocet > 1 ? `Rozpětí ${kc(z.prodej.nizky)} – ${kc(z.prodej.vysoky)}` : undefined} />
      <Metric title="Nefunkční" value={z.nakup ? kc(z.nakup.stred) : '—'}
        sub={z.nakup ? (z.nakup.zdroj === 'prodeje' ? plural(z.nakup.pocet, 'prodaný', 'prodané', 'prodaných') : `z ${plural(z.nakup.pocet, 'nabídky', 'nabídek', 'nabídek')}`) : undefined}
        tip={z.nakup?.zdroj === 'nabidky' ? 'Levnější čtvrtina dnešních nabídek Kup teď' : undefined} />
      <Metric title="Prodejnost" value={z.prodejnost ? `${z.prodejnost.prodano} / ${z.prodejnost.celkem}` : '—'}
        tip="Kolik skončených aukcí funkčních kusů se prodalo" />
    </div>
  );
}

function SuggestTag({ z }: { z: SuggestRow }) {
  const v = SUGGEST[z.verdikt];
  return (
    <span title={`${z.verdikt !== 'MALO_DAT' ? `${cap(JISTOTA[z.jistota])}. ` : ''}${z.duvod}`}
      className={`text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 border whitespace-nowrap ${v.cls}`}>{v.label}</span>
  );
}

function BrandCard({ z, watched, saving, onWatch, onShow }: { z: SuggestRow & { rady: SuggestRow[] }; watched: boolean; saving: boolean; onWatch: () => void; onShow: () => void }) {
  const [open, setOpen] = useState(false);
  const note = brandNote(z);
  return (
    <article className={`${card} relative overflow-hidden transition-colors hover:border-blue-500/40`}>
      <span className={`absolute inset-x-0 top-0 h-0.5 ${SUGGEST[z.verdikt].bar}`} aria-hidden />
      <div className="p-3 short:p-2.5 space-y-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-[14px] font-light tracking-[0.12em] uppercase text-[var(--text-main)] truncate">{z.nazev}</h3>
          <SuggestTag z={z} />
          <span className="ml-auto flex-shrink-0">
            {watched
              ? <span className="h-7 text-[9.5px] uppercase tracking-widest font-semibold text-amber-500 inline-flex items-center gap-1" title="Sledovaná značka: hledá se i na eBay"><Star className="w-3 h-3 fill-current" aria-hidden /> Sledováno</span>
              : <button type="button" onClick={onWatch} disabled={saving} title="Sledovat (hledá se i na eBay)"
                  className="h-7 px-2.5 border border-[var(--border-strong)] text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-faint)] hover:text-amber-500 hover:border-amber-500/50 inline-flex items-center gap-1 disabled:opacity-50 touch-manipulation transition-colors">
                  {saving ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Star className="w-3 h-3" aria-hidden />} Sledovat
                </button>}
          </span>
        </div>
        <SuggestMetrics z={z} />
        <MarginBar z={z} />
        {note && <p className="text-[10px] text-[var(--text-faint)] leading-snug line-clamp-2" title={z.duvod}>{note}</p>}
      </div>
      <div className="px-3 short:px-2.5 border-t border-[var(--border-color)] flex items-center justify-between gap-2">
        <button type="button" onClick={onShow} className={linkBtn} title={z.nabidka.zaTyden != null ? `~${z.nabidka.zaTyden} nových za týden` : undefined}>
          {z.nabidka.aktivni ? <>{num(z.nabidka.aktivni)} v nabídce{z.nabidka.doporucene ? <span className="text-emerald-600 dark:text-emerald-400"> · {z.nabidka.doporucene} doporuč.</span> : null}</> : 'Nic v nabídce'} →
        </button>
        {z.rady.length > 0 && (
          <button type="button" onClick={() => setOpen(x => !x)} aria-expanded={open} className={linkBtn}>
            Řady <span className="font-mono tracking-normal">{z.rady.length}</span> <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <ul className="border-t border-[var(--border-color)] divide-y divide-[var(--border-color)] bg-[var(--bg-main)]/40">
          {z.rady.map(r => {
            const n = brandNote(r);
            return (
              <li key={r.klic} className="px-3 short:px-2.5 py-2.5 space-y-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11.5px] font-semibold text-[var(--text-main)] truncate">{r.nazev}</span>
                  <SuggestTag z={r} />
                </div>
                <SuggestMetrics z={r} />
                <MarginBar z={r} />
                {n && <p className="text-[9.5px] text-[var(--text-faint)] leading-snug line-clamp-2" title={r.duvod}>{n}</p>}
              </li>
            );
          })}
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
      setMsg({ ok: true, text: 'Uloženo, přepočítávám…' });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Uložení selhalo' }); }
    finally { setBusy(false); }
  };

  const input = 'h-8 px-2.5 w-full bg-[var(--bg-card)] border border-[var(--border-strong)] text-[12px] focus:outline-none focus:border-blue-500 text-[var(--text-main)] font-mono';
  const lbl = `${label} mb-1 block`;
  return (
    <section className={card}>
      <div className="px-3.5 py-2 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between">
        <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)]">Nastavení radaru</h2>
        <button type="button" onClick={onClose} aria-label="Zavřít nastavení" className="w-7 h-7 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)]"><X className="w-4 h-4" aria-hidden /></button>
      </div>
      <div className="p-3.5 short:p-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_2fr] gap-3">
        <label className="block" title="Nákup až k tobě: cena + poštovné + poplatky">
          <span className={lbl}>Limit nákupu (Kč)</span>
          <input type="number" inputMode="numeric" min={100} max={500000} step={100} value={limit} onChange={e => setLimit(e.target.value)} className={input} />
        </label>
        <label className="block" title="Rezerva na nečekané opravy, v % z prodejní ceny">
          <span className={lbl}>Rezerva (%)</span>
          <input type="number" inputMode="numeric" min={0} max={60} value={rezerva} onChange={e => setRezerva(e.target.value)} className={input} />
        </label>
        <label className="block" title="Hledají se i na eBay; u starožitností z Aukra radar čte popis">
          <span className={lbl}>Sledované značky (čárkou)</span>
          <input type="text" value={brands} onChange={e => setBrands(e.target.value)} placeholder="seiko, prim" className={input} />
        </label>
        <div className="sm:col-span-3 flex items-center gap-3 flex-wrap">
          <button type="button" onClick={save} disabled={busy} className={btn}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden />} Uložit
          </button>
          {msg
            ? <span className={`text-[11px] ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-400'}`} role="status">{msg.text}</span>
            : <span className="text-[10.5px] text-[var(--text-faint)]">
                Servis {kc(a.servis)}, poplatky {a.poplatkyPct} % a cíl {kc(a.cilZisk)} jsou z <Link href="/market" className="text-blue-500 dark:text-blue-400 hover:underline">Profit AI</Link>.
              </span>}
        </div>
      </div>
    </section>
  );
}
