'use client';
import { InfoTip } from '@/components/ui/InfoTip';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  TrendingUp, Search, Check, Loader2, ExternalLink, RefreshCw, Sparkles, ChevronDown, Package, User, Watch, Globe,
  Flag, Plus, X, Eye, SlidersHorizontal, ArrowRight, Clock, CircleDot,
} from 'lucide-react';
import type { Brief, BriefItem } from '@/lib/morningBrief';
import type { PriceStats } from '@/lib/marketPrices';
import type { WatchBoard, WatchRow } from '@/lib/marketWatch';

type SearchResult = {
  orders: { id: number; title: string; stav: string; typ: string; kalibr: string | null; serial: string | null; zakaznik: string | null; cena: number | null; prodano: boolean; prodano_mena: string | null }[];
  customers: { id: number; jmeno: string; kontakt: string | null; zakazek: number }[];
  parts: { id: number; nazev: string; skladem: number; lokace: string | null; kompatibilita: string | null }[];
};
type PriceResult = { stats: PriceStats; history: { at: string; median_eur: number; pocet: number }[] };
type Tone = 'ok' | 'bad' | 'warn' | undefined;

const kc = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} Kč`);
const eur = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} €`);
const short = (n: number | null | undefined) => (n == null ? '—' : n >= 10000 ? `${Math.round(n / 1000)} tis.` : `${Math.round(n).toLocaleString('cs-CZ')}`);
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '—');
const stamp = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
const signed = (n: number) => `${n >= 0 ? '+' : ''}${kc(n)}`;
const toneCls = (t: Tone) => (t === 'ok' ? 'text-emerald-500' : t === 'bad' ? 'text-red-400' : t === 'warn' ? 'text-amber-500' : 'text-[var(--text-main)]');
const KANAL: Record<string, string> = { web: 'web', ebay: 'eBay', aukro: 'Aukro', osobne: 'osobně', jine: 'jinak' };

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)] min-w-0';
const head = 'px-4 py-2.5 short:py-2 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between gap-3 min-w-0';
const h2 = 'text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2 min-w-0';
const meta = 'text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]';
const ghostBtn = 'text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)] flex items-center gap-1.5 disabled:opacity-50';
const iconBtn = 'w-7 h-7 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)] flex-shrink-0';
const inputCls = 'border border-[var(--border-strong)] text-[var(--text-main)] focus:outline-none focus:border-blue-500 placeholder:text-[var(--text-faint)]';
const loading = <p className={`p-4 ${meta}`}>Načítám…</p>;

const BAR: Record<BriefItem['tone'], string> = { urgent: 'bg-red-500', action: 'bg-amber-500', info: 'bg-blue-500/60' };

const VERDICT: Record<WatchRow['verdict'], string> = {
  'vyplatí se': 'border-emerald-500/50 text-emerald-500 bg-emerald-500/10',
  'na hraně': 'border-amber-500/50 text-amber-500 bg-amber-500/10',
  'nevyplatí se': 'border-red-500/40 text-red-400 bg-red-500/10',
  'málo dat': 'border-[var(--border-strong)] text-[var(--text-faint)]',
  'čeká na data': 'border-[var(--border-strong)] text-[var(--text-faint)]',
};
// Nahoře to, co se vyplatí koupit (jen pořadí zobrazení).
const VERDICT_ORDER: Record<WatchRow['verdict'], number> = { 'vyplatí se': 0, 'na hraně': 1, 'nevyplatí se': 2, 'málo dat': 3, 'čeká na data': 4 };

const TRH_INFO = 'Prodej = medián inzerovaných pevných cen na eBay.de (ne skutečné prodeje, bez poštovného). '
  + 'Max. nákup = medián − poplatky − servis − cílový zisk. Zbyde = při nákupu za vaše zapsané nákupní ceny, jinak za levnou čtvrtinu eBay. '
  + 'Obnovuje se samo 1× denně.';

export default function ProfitAI() {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [briefError, setBriefError] = useState('');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<SearchResult | null>(null);
  const [prices, setPrices] = useState<PriceResult | null>(null);
  const [pricesBusy, setPricesBusy] = useState(false);
  const [pricesError, setPricesError] = useState('');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [listing, setListing] = useState('');
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilot, setCopilot] = useState('');
  const [watch, setWatch] = useState<WatchBoard | null>(null);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState('');
  const [newWatch, setNewWatch] = useState('');
  const [assumeOpen, setAssumeOpen] = useState(false);

  const loadWatch = useCallback(async () => {
    try {
      const r = await fetch('/api/market/watch', { cache: 'no-store' });
      const d = await r.json();
      if (r.ok) setWatch(d); else setWatchError(d.error || 'Trh se nenačetl');
    } catch { setWatchError('Trh se nenačetl'); }
  }, []);
  useEffect(() => { const t = setTimeout(loadWatch, 0); return () => clearTimeout(t); }, [loadWatch]);

  const watchAction = async (body: Record<string, unknown>) => {
    setWatchBusy(true); setWatchError('');
    try {
      const r = await fetch('/api/market/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Akce selhala');
      setWatch(d);
      if (d.errors?.length) setWatchError(d.errors.join(' · '));
    } catch (e) { setWatchError(e instanceof Error ? e.message : 'Akce selhala'); }
    finally { setWatchBusy(false); }
  };
  const lastWatch = watch?.rows.map(r => r.updatedAt).filter((x): x is string => !!x).sort().pop();

  const loadBrief = useCallback(async () => {
    try {
      const r = await fetch('/api/market/brief', { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Přehled se nenačetl');
      setBrief(d); setBriefError('');
    } catch (e) { setBriefError(e instanceof Error ? e.message : 'Přehled se nenačetl'); }
  }, []);
  useEffect(() => { const t = setTimeout(loadBrief, 0); return () => clearTimeout(t); }, [loadBrief]);

  // Interní hledání s krátkou prodlevou; ceny z eBay až na tlačítko (stojí volání API).
  useEffect(() => {
    const term = q.trim();
    let alive = true; // opožděná odpověď nesmí přepsat novější hledání
    const t = setTimeout(async () => {
      setPrices(null); setPricesError('');
      if (term.length < 2) { setFound(null); return; }
      try {
        const r = await fetch(`/api/market/search?q=${encodeURIComponent(term)}`, { cache: 'no-store' });
        if (!r.ok) throw new Error();
        const d = await r.json();
        if (alive) setFound(d);
      } catch { if (alive) { setFound(null); setPricesError('Hledání se nepovedlo.'); } }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  const loadPrices = async (refresh = false) => {
    setPricesBusy(true); setPricesError('');
    try {
      const r = await fetch('/api/market/prices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q, refresh }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Ceny se nenačetly');
      setPrices(d);
    } catch (e) { setPricesError(e instanceof Error ? e.message : 'Ceny se nenačetly'); }
    finally { setPricesBusy(false); }
  };

  const snooze = async (key: string) => {
    const res = await fetch('/api/market/brief', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ snooze: key }) }).catch(() => null);
    if (!res?.ok) { setBriefError('Odložení se neuložilo.'); return; }
    setBrief(b => (b ? { ...b, items: b.items.filter(i => i.key !== key), snoozed: b.snoozed + 1 } : b));
  };

  const runCopilot = async () => {
    if (listing.trim().length < 20) return;
    setCopilotBusy(true); setCopilot('');
    try {
      const r = await fetch('/api/market/copilot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listing }) });
      const d = await r.json();
      setCopilot(r.ok ? d.result : `Chyba: ${d.error || 'Analýza selhala'}`);
    } catch { setCopilot('Chyba: server neodpovídá.'); }
    finally { setCopilotBusy(false); }
  };

  const today = new Date().toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' });
  const ownSales = found?.orders.filter(o => o.prodano && o.cena != null) ?? [];
  const rows = watch ? [...watch.rows].sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict]) : [];
  const t = brief?.totals;
  const marginPct = t && t.revenueCzk > 0 ? (t.marginCzk / t.revenueCzk) * 100 : null;
  const bound = brief?.forSale.reduce((a, r) => a + (r.costCzk ?? 0), 0) ?? 0;
  const boundKnown = !!brief?.forSale.every(r => r.costKnown);
  const stale = brief?.forSale.filter(r => r.days != null && r.days >= 60).length ?? 0;

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-5 short:space-y-3 pb-16">
      {/* HLAVIČKA + HLEDÁNÍ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 short:pb-2">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" /> Profit AI
          </h1>
          <p className={`${meta} mt-1`}>{today}</p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search" value={q} onChange={e => setQ(e.target.value)}
            aria-label="Hledat" placeholder="Zakázka, zákazník, díl, kalibr, v. č.…"
            className={`w-full pl-9 pr-3 h-8 text-xs rounded-sm ${inputCls} bg-[var(--bg-card)]`}
          />
        </div>
      </div>

      {/* VÝSLEDKY HLEDÁNÍ */}
      {q.trim().length >= 2 && (
        <section className={card}>
          <div className={head}>
            <h2 className={h2}><Search className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" /> <span className="truncate">„{q.trim()}“</span></h2>
            <button type="button" onClick={() => setQ('')} aria-label="Zavřít hledání" title="Zavřít" className={iconBtn}><X className="w-3.5 h-3.5" /></button>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5">
            <div className="space-y-3 min-w-0">
              {!found ? <p className={meta}>Hledám…</p> : (
                <>
                  <ResultGroup icon={Watch} title="Zakázky" empty="Žádná zakázka.">
                    {found.orders.map(o => (
                      <Link key={o.id} href={`/orders/${o.id}`} className="flex items-center gap-2 py-1.5 group">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11.5px] font-semibold text-[var(--text-main)] truncate group-hover:text-blue-400">#{o.id} {o.title}</p>
                          <p className="text-[10px] text-[var(--text-faint)] truncate">{[o.stav, o.typ === 'Flip' ? 'flip' : o.zakaznik, o.kalibr, o.serial && `v. č. ${o.serial}`].filter(Boolean).join(' · ')}</p>
                        </div>
                        {o.cena != null && <span className="text-[11px] font-mono text-[var(--text-muted)] flex-shrink-0">{o.prodano_mena === 'EUR' ? eur(o.cena) : kc(o.cena)}</span>}
                      </Link>
                    ))}
                  </ResultGroup>
                  {found.customers.length > 0 && (
                    <ResultGroup icon={User} title="Zákazníci" empty="">
                      {found.customers.map(c => (
                        <div key={c.id} className="py-1.5 text-[11.5px] text-[var(--text-main)] flex justify-between gap-2">
                          <span className="truncate">{c.jmeno}{c.kontakt && <span className="text-[var(--text-faint)]"> · {c.kontakt}</span>}</span>
                          <span className="text-[10px] font-mono text-[var(--text-faint)] flex-shrink-0">{c.zakazek}×</span>
                        </div>
                      ))}
                    </ResultGroup>
                  )}
                  {found.parts.length > 0 && (
                    <ResultGroup icon={Package} title="Díly" empty="">
                      {found.parts.map(p => (
                        <Link key={p.id} href="/inventory" className="py-1.5 text-[11.5px] text-[var(--text-main)] flex justify-between gap-2 hover:text-blue-400">
                          <span className="truncate">{p.nazev}{p.lokace && <span className="text-[var(--text-faint)]"> · {p.lokace}</span>}</span>
                          <span className={`text-[10px] font-mono flex-shrink-0 ${p.skladem > 0 ? 'text-emerald-500' : 'text-red-400'}`}>{p.skladem} ks</span>
                        </Link>
                      ))}
                    </ResultGroup>
                  )}
                </>
              )}
            </div>

            {/* Ceny na trhu */}
            <div className="min-w-0 border-t md:border-t-0 md:border-l border-[var(--border-color)] pt-3 md:pt-0 md:pl-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className={`${meta} text-[9px]`}>Ceny na trhu</h3>
                <a href={`https://aukro.cz/vysledky-vyhledavani?text=${encodeURIComponent(q.trim())}`} target="_blank" rel="noreferrer" className={ghostBtn}>
                  Aukro <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              {ownSales.length > 0 && (
                <p className="text-[11px] text-[var(--text-muted)] truncate" title="Moje prodeje">
                  <span className="text-[var(--text-faint)]">Moje: </span>
                  {ownSales.map(o => `#${o.id} ${o.prodano_mena === 'EUR' ? eur(o.cena) : kc(o.cena)}`).join(' · ')}
                </p>
              )}
              {!prices && (
                <button type="button" onClick={() => loadPrices()} disabled={pricesBusy}
                  className="h-8 px-3 border border-[var(--border-strong)] text-[10px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 flex items-center gap-2 disabled:opacity-50">
                  {pricesBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5 text-blue-400" />} Ceny na eBay.de
                </button>
              )}
              {pricesError && <p className="text-[11px] text-red-400">{pricesError}</p>}
              {prices && <PricePanel data={prices} onRefresh={() => loadPrices(true)} busy={pricesBusy}
                watched={!!watch?.rows.some(r => r.dotaz === prices.stats.dotaz)} onWatch={() => watchAction({ action: 'add', q: prices.stats.dotaz })} />}
            </div>
          </div>
        </section>
      )}

      {briefError && <p className="text-xs text-red-400">{briefError}</p>}

      {/* ČÍSLA */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <Kpi label="Zisk" bar="bg-emerald-500" title="Součet prodejů s úplnými čísly (nákup, prodejní cena, kanál)"
          value={t ? (t.count ? kc(t.marginCzk) : '—') : '…'} tone={t && t.count ? (t.marginCzk >= 0 ? 'ok' : 'bad') : undefined}
          sub={t ? <>{t.count} {plural(t.count, 'prodej', 'prodeje', 'prodejů')}{t.incomplete > 0 && <span className="text-amber-500" title="Prodeje bez úplných čísel se do součtů nepočítají"> · {t.incomplete}× neúplné</span>}</> : null} />
        <Kpi label="Zisk / kus" bar="bg-emerald-500/60" title="Průměrný zisk na prodaný kus"
          value={t ? kc(t.avgMarginCzk) : '…'} sub={marginPct != null ? `marže ${Math.round(marginPct)} %` : null} />
        <Kpi label="Do prodeje" bar="bg-blue-500/70" title="Průměrně dní od přijetí do prodeje"
          value={t ? (t.avgDays == null ? '—' : `${Math.round(t.avgDays)} d`) : '…'} sub="průměr" />
        <Kpi label="Na prodej" bar="bg-purple-500/70" title="Vázáno v kusech na prodej (nákup + díly + ostatní náklady)"
          value={brief ? (brief.forSale.length === 0 ? '—' : boundKnown ? kc(bound) : '?') : '…'}
          tone={brief && brief.forSale.length > 0 && !boundKnown ? 'warn' : undefined}
          sub={brief ? <>{brief.forSale.length} ks{!boundKnown && brief.forSale.length > 0 ? ' · chybí nákup' : ''}{stale > 0 && <span className="text-amber-500"> · {stale}× přes 60 d</span>}</> : null} />
        <Kpi label="Servis 90 d" bar="bg-[var(--border-strong)]" title="Tržby za servis za posledních 90 dní" className="col-span-2 sm:col-span-1"
          value={brief ? kc(brief.repairs90.revenueCzk) : '…'}
          sub={brief ? `${brief.repairs90.count} ${plural(brief.repairs90.count, 'zakázka', 'zakázky', 'zakázek')}` : null} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 short:gap-3 items-start">
        {/* LEVÝ SLOUPEC: dnes + trh + poradce */}
        <div className="flex flex-col gap-4 sm:gap-5 short:gap-3 min-w-0">
          {/* DNES */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}><Clock className="w-3.5 h-3.5 text-amber-500" /> Dnes {brief && <span className="text-[var(--text-faint)] font-normal font-mono">{brief.items.length}</span>}</h2>
              {brief?.snoozed ? <span className={meta} title="Vrátí se zítra v 6:00">{brief.snoozed} odloženo</span> : null}
            </div>
            {!brief ? loading : brief.items.length === 0 ? (
              <p className="px-4 py-3 text-[11px] text-emerald-500 flex items-center gap-2"><Check className="w-3.5 h-3.5" /> Nic nečeká.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-color)] max-h-[26rem] short:max-h-[70vh] overflow-y-auto no-scrollbar">
                {brief.items.map(i => (
                  <li key={i.key} className="flex items-stretch gap-3 pr-2">
                    <span className={`w-[3px] flex-shrink-0 ${BAR[i.tone]}`} aria-hidden />
                    <div className="min-w-0 flex-1 py-2">
                      {i.href ? (
                        <Link href={i.href} className="block text-[12px] font-semibold text-[var(--text-main)] leading-snug hover:text-blue-400">{i.title}</Link>
                      ) : <p className="text-[12px] font-semibold text-[var(--text-main)] leading-snug">{i.title}</p>}
                      {(i.detail || i.links) && (
                        <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                          {i.detail && <p className="text-[10.5px] text-[var(--text-muted)] truncate min-w-0" title={i.detail}>{i.detail}</p>}
                          {i.links?.map(l => <Link key={l.href} href={l.href} className="h-5 px-1.5 border border-[var(--border-strong)] text-[10px] font-mono text-[var(--text-main)] hover:border-blue-500 flex items-center flex-shrink-0">{l.label}</Link>)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center flex-shrink-0">
                      {i.href && (
                        <Link href={i.href} aria-label={i.hrefLabel || 'Otevřít'} title={i.hrefLabel || 'Otevřít'} className={`${iconBtn} hover:text-blue-400`}>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      )}
                      <button type="button" onClick={() => snooze(i.key)} title="Odložit do zítřejšího rána"
                        className="h-7 px-1.5 text-[9px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)]">Zítra</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* TRH */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}>
                <Globe className="w-3.5 h-3.5 text-blue-400" /> Trh
                <InfoTip label="Jak Trh počítá" small>{TRH_INFO}</InfoTip>
              </h2>
              <div className="flex items-center gap-3 min-w-0">
                {watch && (
                  <button type="button" onClick={() => setAssumeOpen(o => !o)} aria-expanded={assumeOpen}
                    title="Předpoklady výpočtu: servis na kus, poplatky, cílový zisk"
                    className={`${ghostBtn} font-mono normal-case tracking-normal text-[10px] ${assumeOpen ? 'text-[var(--text-main)]' : ''}`}>
                    <SlidersHorizontal className="w-3 h-3 flex-shrink-0" />
                    <span className="hidden sm:inline truncate">{short(watch.assume.servis)} · {watch.assume.poplatkyPct} % · cíl {short(watch.assume.cilZisk)}</span>
                  </button>
                )}
                <button type="button" onClick={() => watchAction({ action: 'refresh' })} disabled={watchBusy}
                  title="Načíst znovu modely starší ~20 h (jinak se obnovují samy jednou denně)" className={ghostBtn}>
                  <RefreshCw className={`w-3 h-3 ${watchBusy || watch?.busy ? 'animate-spin' : ''}`} />
                  <span className="font-mono normal-case tracking-normal text-[10px]">{lastWatch ? stamp(lastWatch) : 'Načíst'}</span>
                </button>
              </div>
            </div>

            {watch && assumeOpen && (
              <div className="px-4 py-2.5 border-b border-[var(--border-color)] bg-[var(--bg-main)] grid grid-cols-3 gap-2">
                {([['servis', 'Servis / kus', 'Kč'], ['poplatkyPct', 'Poplatky', '%'], ['cilZisk', 'Cílový zisk', 'Kč']] as const).map(([k, label, unit]) => (
                  <label key={k} className="min-w-0" title="Uloží se po opuštění pole">
                    <span className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] mb-1 truncate">{label}</span>
                    <span className="relative block">
                      <input type="number" inputMode="numeric" min={0} defaultValue={watch.assume[k]} key={`${k}-${watch.assume[k]}`}
                        onBlur={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== watch.assume[k]) watchAction({ action: 'assume', [k]: v }); }}
                        className={`w-full h-7 pl-2 pr-7 text-[12px] font-mono ${inputCls} bg-[var(--bg-card)]`} />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-faint)] pointer-events-none">{unit}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}

            {!watch ? loading
              : rows.length === 0 ? <p className="px-4 py-3 text-[11px] text-[var(--text-faint)]">Nic nesledujete.</p> : (
                <ul className="divide-y divide-[var(--border-color)]">
                  {rows.map(r => <WatchItem key={r.dotaz} r={r} onRemove={() => watchAction({ action: 'remove', q: r.dotaz })} />)}
                </ul>
              )}

            <div className="px-4 py-2.5 border-t border-[var(--border-color)] space-y-2">
              <form onSubmit={e => { e.preventDefault(); if (newWatch.trim().length >= 2) { watchAction({ action: 'add', q: newWatch }); setNewWatch(''); } }} className="flex gap-2">
                <input value={newWatch} onChange={e => setNewWatch(e.target.value)} aria-label="Sledovat model" placeholder="Sledovat model, např. poljot sturmanskie"
                  className={`flex-1 min-w-0 h-7 px-2.5 text-[11px] bg-[var(--bg-main)] ${inputCls}`} />
                <button type="submit" disabled={watchBusy || newWatch.trim().length < 2} aria-label="Přidat model" title="Přidat"
                  className="h-7 w-8 border border-[var(--border-strong)] text-[var(--text-main)] hover:border-blue-500 flex items-center justify-center disabled:opacity-40">
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
              {watch && watch.suggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {watch.suggestions.slice(0, 6).map(sg => (
                    <button key={sg} type="button" disabled={watchBusy} onClick={() => watchAction({ action: 'add', q: sg })} title="Sledovat"
                      className="h-6 px-2 border border-dashed border-[var(--border-strong)] text-[10px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-blue-500 disabled:opacity-40">+ {sg}</button>
                  ))}
                </div>
              )}
              {watchError && <p className="text-[10.5px] text-red-400">{watchError}</p>}
            </div>
          </section>

          {/* NÁKUPNÍ PORADCE */}
          <section className={card}>
            <button type="button" onClick={() => setCopilotOpen(o => !o)} aria-expanded={copilotOpen}
              title="Gemini porovná inzerát s vašimi nákupy, prodeji a cenami z eBay: varovné signály, max. cena, zpráva prodejci. Stojí 1 dotaz z denního limitu."
              className={`${head} w-full text-left ${copilotOpen ? '' : 'border-b-0'}`}>
              <span className={h2}><Sparkles className="w-3.5 h-3.5 text-blue-400" /> Posoudit inzerát</span>
              {copilotOpen && <span className="ml-auto mr-2 text-[10px] normal-case tracking-normal text-[var(--text-faint)] truncate">AI porovná s vašimi prodeji a eBay · 1 dotaz</span>}
              <ChevronDown className={`w-4 h-4 text-[var(--text-faint)] transition-transform ${copilotOpen ? 'rotate-180' : ''}`} />
            </button>
            {copilotOpen && (
              <div className="p-4 space-y-2.5">
                <textarea value={listing} onChange={e => setListing(e.target.value)} rows={4} aria-label="Text inzerátu" placeholder="Vložte text inzerátu (Aukro, Bazoš, eBay…)"
                  className={`w-full p-2.5 text-xs resize-y bg-[var(--bg-main)] ${inputCls}`} />
                <button type="button" onClick={runCopilot} disabled={copilotBusy || listing.trim().length < 20}
                  className="h-8 px-4 bg-blue-600 hover:bg-blue-500 text-white text-[10px] uppercase tracking-widest font-semibold flex items-center gap-2 disabled:opacity-50">
                  {copilotBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Posoudit
                </button>
                {copilot && <div className="p-3 border border-[var(--border-color)] bg-[var(--bg-main)] text-[12px] leading-relaxed text-[var(--text-main)] whitespace-pre-wrap break-words">{copilot}</div>}
              </div>
            )}
          </section>
        </div>

        {/* PRAVÝ SLOUPEC: na prodej + prodáno + cesta */}
        <div className="flex flex-col gap-4 sm:gap-5 short:gap-3 min-w-0">
          {/* NA PRODEJ */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}><Watch className="w-3.5 h-3.5 text-purple-400" /> Na prodej {brief && <span className="text-[var(--text-faint)] font-normal font-mono">{brief.forSale.length}</span>}</h2>
            </div>
            {!brief ? loading : brief.forSale.length === 0 ? <p className="px-4 py-3 text-[11px] text-[var(--text-faint)]">Nic není na prodej.</p> : (
              <ul className="divide-y divide-[var(--border-color)]">
                {brief.forSale.map(r => (
                  <li key={r.id}>
                    <Link href={`/orders/${r.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-[var(--bg-hover)] group">
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-semibold text-[var(--text-main)] truncate group-hover:text-blue-400">{r.title}</p>
                        <p className="flex gap-2 mt-0.5 text-[9.5px] uppercase tracking-wider">
                          <Channel on={r.channels.web} warn={!r.channels.webPhoto} title={r.channels.webPhoto ? 'Na webu' : 'Na webu bez fotky'}>web</Channel>
                          <Channel on={r.channels.ebay} title="eBay">eBay</Channel>
                          <Channel on={r.channels.aukro} title="Aukro">Aukro</Channel>
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0" title={r.costKnown ? `Náklad ${kc(r.costCzk)}` : 'Chybí nákupní cena'}>
                        <p className="text-[12px] font-mono text-[var(--text-main)]">{kc(r.askCzk)}</p>
                        {!r.costKnown && <p className="text-[9.5px] text-amber-500">bez nákupu</p>}
                      </div>
                      <span className={`w-11 text-right text-[10.5px] font-mono flex-shrink-0 ${r.days != null && r.days >= 60 ? 'text-amber-500' : 'text-[var(--text-faint)]'}`}
                        title={r.since ? `Na prodej od ${date(r.since)}` : 'Datum vystavení chybí'}>
                        {r.days == null ? '—' : `${r.days} d`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* PRODÁNO */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}><TrendingUp className="w-3.5 h-3.5 text-emerald-400" /> Prodáno</h2>
              {brief && brief.totals.incomplete > 0 && (
                <span className="text-[9.5px] uppercase tracking-widest text-amber-500" title="Prodeje bez úplných čísel se do součtů nepočítají (viz Cesta → Znát svá čísla)">
                  {brief.totals.incomplete}× bez čísel
                </span>
              )}
            </div>
            {!brief ? loading : brief.sold.length === 0 ? <p className="px-4 py-3 text-[11px] text-[var(--text-faint)]">Zatím nic.</p> : (
              <ul className="divide-y divide-[var(--border-color)]">
                {brief.sold.slice(0, 8).map(s => (
                  <li key={s.id}>
                    <Link href={`/orders/${s.id}?tab=market`} className="flex items-center gap-3 px-4 py-2 hover:bg-[var(--bg-hover)] group">
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-semibold text-[var(--text-main)] truncate group-hover:text-blue-400">{s.title}</p>
                        <p className="text-[10px] text-[var(--text-faint)] truncate">{[date(s.soldAt), s.kanal && KANAL[s.kanal], s.days != null && `${s.days} d`].filter(Boolean).join(' · ')}</p>
                      </div>
                      {s.marginCzk != null ? (
                        <div className="text-right flex-shrink-0">
                          <p className={`text-[12px] font-mono ${s.marginCzk >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>{signed(s.marginCzk)}</p>
                          {s.marginPct != null && <p className="text-[10px] font-mono text-[var(--text-faint)]">{Math.round(s.marginPct)} %</p>}
                        </div>
                      ) : <span className="text-[10px] text-amber-500 flex-shrink-0 text-right max-w-[45%] truncate" title={`Chybí: ${s.missing.join(', ')}`}>chybí {s.missing.join(', ')}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* CESTA */}
          <Roadmap brief={brief} />
        </div>
      </div>
    </div>
  );
}

function Roadmap({ brief }: { brief: Brief | null }) {
  const [openStage, setOpenStage] = useState<string | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const STEP_LIMIT = 4;
  return (
    <section className={card}>
      <div className={head}>
        <h2 className={h2}><Flag className="w-3.5 h-3.5 text-emerald-400" /> Cesta</h2>
        {brief && <span className={`${meta} font-mono`}>{brief.roadmap.filter(s => s.done).length}/{brief.roadmap.length}</span>}
      </div>
      {!brief ? loading : (
        <ol className="divide-y divide-[var(--border-color)]">
          {brief.roadmap.map((s, idx) => {
            const current = brief.roadmap.findIndex(x => !x.done) === idx;
            const open = openStage === s.key || (openStage === null && current);
            const steps = allSteps ? s.steps : s.steps.slice(0, STEP_LIMIT);
            return (
              <li key={s.key} className={current ? 'bg-emerald-500/[0.04]' : ''}>
                <button type="button" onClick={() => { setOpenStage(open ? '' : s.key); setAllSteps(false); }} aria-expanded={open}
                  className="w-full flex items-center gap-3 px-4 py-2 text-left">
                  <span className={`w-5 h-5 flex-shrink-0 rounded-full flex items-center justify-center text-[9.5px] font-mono border ${
                    s.done ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-500' : current ? 'border-emerald-500 text-emerald-500' : 'border-[var(--border-strong)] text-[var(--text-faint)]'}`}>
                    {s.done ? <Check className="w-3 h-3" /> : idx + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[11.5px] font-semibold truncate ${s.done || current ? 'text-[var(--text-main)]' : 'text-[var(--text-muted)]'}`}>{s.title}</span>
                    {(open || current) && <span className="block text-[10px] text-[var(--text-faint)] truncate" title={s.metric}>{s.metric}</span>}
                  </span>
                  <span className="w-14 h-1 bg-[var(--border-color)] flex-shrink-0 overflow-hidden" title={`${Math.round(s.progress * 100)} %`}>
                    <span className={`block h-full ${s.done ? 'bg-emerald-500' : 'bg-emerald-500/60'}`} style={{ width: `${Math.round(Math.max(0, Math.min(1, s.progress)) * 100)}%` }} />
                  </span>
                </button>
                {open && (
                  <div className="px-4 pb-2.5 pl-12 space-y-1.5">
                    <p className="text-[11px] text-[var(--text-muted)] leading-snug flex items-start gap-1.5">
                      <span className="min-w-0">{s.goal}</span>
                      <span className="flex-shrink-0 -mt-0.5"><InfoTip label="Proč" small align="right">{s.why}</InfoTip></span>
                    </p>
                    {steps.length > 0 && (
                      <ul className="space-y-1">
                        {steps.map((st, i) => (
                          <li key={i} className="text-[11px] leading-snug">
                            {st.href ? (
                              <Link href={st.href} className="flex items-start gap-1.5 text-[var(--text-main)] hover:text-blue-400">
                                <ArrowRight className="w-3 h-3 mt-0.5 flex-shrink-0 text-emerald-500" /> <span className="min-w-0 break-words">{st.text}</span>
                              </Link>
                            ) : (
                              <span className="flex items-start gap-1.5 text-[var(--text-muted)]"><CircleDot className="w-3 h-3 mt-0.5 flex-shrink-0 text-[var(--text-faint)]" /> <span className="min-w-0 break-words">{st.text}</span></span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {!allSteps && s.steps.length > STEP_LIMIT && (
                      <button type="button" onClick={() => setAllSteps(true)} className={ghostBtn}>+ {s.steps.length - STEP_LIMIT} další</button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function WatchItem({ r, onRemove }: { r: WatchRow; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const cap = r.dotaz.replace(/(^|\s)\S/g, c => c.toUpperCase());
  const hasNumbers = r.verdict !== 'čeká na data' && r.listings > 0;
  const own = [
    r.own.bought > 0 && `koupeno ${r.own.bought}× ø ${kc(r.own.avgBuyCzk)}`,
    r.own.sold > 0 && `prodáno ${r.own.sold}× ø ${r.own.avgMarginCzk != null ? signed(r.own.avgMarginCzk) : '—'}`,
    ...r.own.forSale.map(f => `#${f.id} na prodej za ${kc(f.askCzk)}`),
  ].filter(Boolean).join(' · ');
  const sellSub = r.listings >= 10 && r.p25Czk != null ? `běžně ${short(r.p25Czk)}–${short(r.p75Czk)} · ${r.listings} inzerátů` : `${r.listings} inzerátů`;
  const roomSub = r.buyRefSource ? `při nákupu ${short(r.buyRefCzk)} (${r.buyRefSource})` : 'chybí nákupní cena';
  const canOpen = hasNumbers || !!own;

  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-2 min-w-0">
        <button type="button" onClick={() => canOpen && setOpen(o => !o)} aria-expanded={open} disabled={!canOpen}
          className="flex items-center gap-2 min-w-0 flex-1 text-left disabled:cursor-default" title={canOpen ? 'Podrobnosti' : undefined}>
          <span className="text-[12px] font-semibold text-[var(--text-main)] truncate">{cap}</span>
          <span className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 border flex-shrink-0 ${VERDICT[r.verdict]}`}>{r.verdict}</span>
          {r.trendPct != null && Math.abs(r.trendPct) >= 1 && (
            <span className={`text-[10px] font-mono flex-shrink-0 ${r.trendPct > 0 ? 'text-emerald-500' : 'text-red-400'}`} title={`Medián proti stavu před ${r.trendDays} dny`}>
              {r.trendPct > 0 ? '▲' : '▼'}{Math.abs(Math.round(r.trendPct))} %
            </span>
          )}
          {canOpen && <ChevronDown className={`w-3 h-3 flex-shrink-0 text-[var(--text-faint)] transition-transform ${open ? 'rotate-180' : ''}`} />}
        </button>
        <a href={`https://www.ebay.de/sch/i.html?_nkw=${encodeURIComponent(r.dotaz)}&_sacat=31387`} target="_blank" rel="noreferrer"
          aria-label="Otevřít hledání na eBay.de" title="Hledání na eBay.de" className={`${iconBtn} w-6 h-6`}><ExternalLink className="w-3 h-3" /></a>
        <button type="button" onClick={onRemove} aria-label="Přestat sledovat" title="Přestat sledovat" className={`${iconBtn} w-6 h-6 hover:text-red-400`}><X className="w-3.5 h-3.5" /></button>
      </div>

      {r.verdict === 'čeká na data' ? (
        <p className="text-[10.5px] text-[var(--text-faint)] mt-0.5" title="Ceny se načtou při příští obnově (do hodiny), nebo klikněte na obnovení">Čeká na první načtení.</p>
      ) : r.listings === 0 ? (
        <p className="text-[10.5px] text-[var(--text-faint)] mt-0.5">Žádný inzerát — zkuste obecnější dotaz.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 mt-1.5">
          <Stat label="Prodej" value={r.listings >= 5 ? kc(r.medianCzk) : '—'} title={`Medián na eBay.de · ${sellSub}`} sub={open ? sellSub : undefined} />
          <Stat label="Max. nákup" value={r.maxBuyCzk != null && r.maxBuyCzk > 0 ? kc(r.maxBuyCzk) : r.maxBuyCzk != null ? 'nevyjde' : '—'}
            tone={r.maxBuyCzk != null && r.maxBuyCzk <= 0 ? 'bad' : undefined} title="Medián − poplatky − servis − cílový zisk" sub={open ? 'ať zbyde cílový zisk' : undefined} />
          <Stat label="Zbyde" value={r.roomCzk != null ? signed(r.roomCzk) : '—'} tone={r.roomCzk == null ? undefined : r.roomCzk >= 0 ? 'ok' : 'bad'}
            title={roomSub} sub={open ? roomSub : undefined} />
        </div>
      )}

      {r.deals.length > 0 && (
        <ul className="mt-1.5 space-y-0.5" aria-label="Teď na eBay pod max. nákupem">
          {r.deals.map(d => (
            <li key={d.url}>
              <a href={d.url} target="_blank" rel="noreferrer" title="Teď na eBay pod max. nákupem"
                className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)] hover:text-blue-400 min-w-0">
                <ArrowRight className="w-3 h-3 flex-shrink-0 text-emerald-500" />
                <span className="truncate flex-1 min-w-0">{d.title}</span>
                {d.auction && <span className="text-[9px] uppercase text-amber-500 flex-shrink-0" title="Aukce — cena ještě poroste">aukce</span>}
                <span className="font-mono text-emerald-500 flex-shrink-0"
                  title={`${d.priceEur.toLocaleString('cs-CZ')} €${d.shipEur ? ` + ${d.shipEur.toLocaleString('cs-CZ')} € poštovné` : ''}`}>{kc(d.totalCzk)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {open && own && <p className="mt-1.5 text-[10.5px] text-[var(--text-muted)]"><span className="text-[var(--text-faint)]">Vaše: </span>{own}</p>}
    </li>
  );
}

function Kpi({ label, value, sub, tone, bar, title, className = '' }: { label: string; value: string; sub?: React.ReactNode; tone?: Tone; bar: string; title?: string; className?: string }) {
  return (
    <div className={`relative ${card} px-3 pt-2.5 pb-2 overflow-hidden ${className}`} title={title}>
      <span className={`absolute inset-x-0 top-0 h-[3px] ${bar}`} aria-hidden />
      <p className="text-[9.5px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)] truncate">{label}</p>
      <p className={`mt-1 font-mono tabular-nums leading-none text-[18px] sm:text-[17px] lg:text-[22px] font-light truncate ${toneCls(tone)}`}>{value}</p>
      <p className="mt-1 min-h-[14px] text-[10px] text-[var(--text-faint)] truncate">{sub}</p>
    </div>
  );
}

function Stat({ label, value, sub, tone, title }: { label: string; value: string; sub?: string; tone?: Tone; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <p className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] truncate">{label}</p>
      <p className={`text-[12.5px] font-mono tabular-nums truncate ${toneCls(tone)}`}>{value}</p>
      {sub && <p className="text-[9.5px] text-[var(--text-faint)] leading-tight mt-0.5 line-clamp-2">{sub}</p>}
    </div>
  );
}

function Channel({ on, warn, title, children }: { on: boolean; warn?: boolean; title: string; children: React.ReactNode }) {
  return (
    <span title={on ? title : `${title}: ne`} className={!on ? 'text-[var(--text-faint)] line-through opacity-60' : warn ? 'text-amber-500' : 'text-emerald-500'}>{children}</span>
  );
}

function ResultGroup({ icon: Icon, title, empty, children }: { icon: typeof Watch; title: string; empty: string; children: React.ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div>
      <h3 className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-1 flex items-center gap-1.5"><Icon className="w-3 h-3" /> {title}</h3>
      {has ? <div className="divide-y divide-[var(--border-color)]">{children}</div>
        : empty ? <p className="text-[11px] text-[var(--text-faint)] py-1">{empty}</p> : null}
    </div>
  );
}

function PricePanel({ data, onRefresh, busy, watched, onWatch }: { data: PriceResult; onRefresh: () => void; busy: boolean; watched: boolean; onWatch: () => void }) {
  const s = data.stats;
  const toKc = (v: number | null) => (v != null && s.kurz_czk ? ` ≈ ${kc(v * s.kurz_czk)}` : '');
  // Ukázky kolem mediánu, každý prodejce nejvýš jednou (jinak jeden obchodník zaplní celý seznam).
  const sellers = new Set<string>();
  const near = (s.median_eur != null
    ? [...s.vzorky].filter(v => v.currency === 'EUR').sort((a, b) => Math.abs(a.price - s.median_eur!) - Math.abs(b.price - s.median_eur!))
    : s.vzorky).filter(v => { const k = v.seller || v.url; if (sellers.has(k)) return false; sellers.add(k); return true; }).slice(0, 5);
  const prev = data.history.length >= 2 ? data.history[data.history.length - 2] : null;
  const range = s.p25_eur != null ? `běžně ${eur(s.p25_eur)}–${eur(s.p75_eur)}` : `rozpětí ${eur(s.min_eur)}–${eur(s.max_eur)}`;
  return (
    <div className="space-y-2">
      {s.pocet < 5 ? (
        <p className="text-[12px] text-amber-500">Málo dat: {s.pocet} použitelných inzerátů.</p>
      ) : (
        <div>
          <p className="font-mono tabular-nums text-[18px] font-light text-[var(--text-main)] leading-none">
            {eur(s.median_eur)}<span className="text-[11px] text-[var(--text-faint)]">{toKc(s.median_eur)}</span>
          </p>
          <p className="text-[10.5px] text-[var(--text-muted)] mt-1">medián · {range}{prev && s.median_eur != null ? ` · minule ${eur(prev.median_eur)}` : ''}</p>
        </div>
      )}
      <p className="text-[10px] text-[var(--text-faint)]"
        title="Inzerované ceny bez poštovného, ne skutečné prodeje. Bez quartz, dílů a mých inzerátů; max. 3 od jednoho prodejce.">
        {s.pocet} z {s.celkem} inzerátů · {s.fromCache ? 'uloženo' : 'načteno'} {stamp(s.vytvoreno)}
      </p>
      <ul className="divide-y divide-[var(--border-color)]">
        {near.map(v => (
          <li key={v.url}>
            <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1.5 text-[11px] hover:text-blue-400 text-[var(--text-muted)] min-w-0">
              <span className="truncate flex-1 min-w-0">{v.title}</span>
              <span className="font-mono text-[var(--text-main)] flex-shrink-0">{v.price.toLocaleString('cs-CZ')} {v.currency === 'EUR' ? '€' : v.currency}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={onRefresh} disabled={busy} className={ghostBtn}>
          <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Znovu
        </button>
        {watched ? <span className="text-[9.5px] uppercase tracking-widest text-emerald-500 flex items-center gap-1.5"><Check className="w-3 h-3" /> V Trhu</span> : (
          <button type="button" onClick={onWatch} className="text-[9.5px] uppercase tracking-widest text-blue-400 hover:text-blue-300 flex items-center gap-1.5">
            <Eye className="w-3 h-3" /> Sledovat
          </button>
        )}
      </div>
    </div>
  );
}
