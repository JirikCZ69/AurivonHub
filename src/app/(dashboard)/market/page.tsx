'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  TrendingUp, Search, AlertTriangle, CircleDot, Info, ArrowRight, Clock, Check, Loader2, ExternalLink, RefreshCw,
  Sparkles, ChevronDown, Package, User, Watch, Globe, Flag, Plus, X, Eye,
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

const kc = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} Kč`);
const eur = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n).toLocaleString('cs-CZ')} €`);
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '—');
const KANAL: Record<string, string> = { web: 'web', ebay: 'eBay', aukro: 'Aukro', osobne: 'osobně', jine: 'jinak' };

const card = 'border border-[var(--border-strong)] bg-[var(--bg-card)]';
const head = 'px-4 sm:px-5 py-3 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between gap-3';
const h2 = 'text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2';

const TONE: Record<BriefItem['tone'], { icon: typeof AlertTriangle; cls: string; bar: string }> = {
  urgent: { icon: AlertTriangle, cls: 'text-red-500 dark:text-red-400', bar: 'bg-red-500' },
  action: { icon: CircleDot, cls: 'text-amber-500 dark:text-amber-400', bar: 'bg-amber-500' },
  info: { icon: Info, cls: 'text-blue-500 dark:text-blue-400', bar: 'bg-blue-500/60' },
};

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
  const searchRef = useRef<HTMLInputElement>(null);
  const [watch, setWatch] = useState<WatchBoard | null>(null);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState('');
  const [newWatch, setNewWatch] = useState('');
  const [openStage, setOpenStage] = useState<string | null>(null);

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
  const watchUpdated = lastWatch ? new Date(lastWatch).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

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

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 short:space-y-3 pb-16">
      {/* HLAVIČKA + HLEDÁNÍ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2.5">
            <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400" /> Profit AI
          </h1>
          <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] mt-1">Ranní přehled · {today}</p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            ref={searchRef} type="search" value={q} onChange={e => setQ(e.target.value)}
            aria-label="Hledat" placeholder="Hledat zakázku, zákazníka, díl, kalibr, v. č.…"
            className="w-full pl-9 pr-3 h-8 bg-[var(--bg-card)] border border-[var(--border-strong)] text-xs rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder:text-[var(--text-faint)]"
          />
        </div>
      </div>

      {/* VÝSLEDKY HLEDÁNÍ */}
      {q.trim().length >= 2 && (
        <section className={card}>
          <div className={head}><h2 className={h2}><Search className="w-4 h-4 text-blue-400" /> Hledání „{q.trim()}“</h2>
            <button type="button" onClick={() => setQ('')} className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)]">Zavřít</button>
          </div>
          <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-4 min-w-0">
              {!found ? <p className="text-[11px] text-[var(--text-faint)]">Hledám…</p> : (
                <>
                  <ResultGroup icon={Watch} title="Zakázky" empty="Žádná zakázka.">
                    {found.orders.map(o => (
                      <Link key={o.id} href={`/orders/${o.id}`} className="flex items-center gap-2 py-2 group">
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
                        <div key={c.id} className="py-2 text-[11.5px] text-[var(--text-main)] flex justify-between gap-2">
                          <span className="truncate">{c.jmeno}{c.kontakt && <span className="text-[var(--text-faint)]"> · {c.kontakt}</span>}</span>
                          <span className="text-[10px] text-[var(--text-faint)] flex-shrink-0">{c.zakazek} zak.</span>
                        </div>
                      ))}
                    </ResultGroup>
                  )}
                  {found.parts.length > 0 && (
                    <ResultGroup icon={Package} title="Díly" empty="">
                      {found.parts.map(p => (
                        <Link key={p.id} href="/inventory" className="py-2 text-[11.5px] text-[var(--text-main)] flex justify-between gap-2 hover:text-blue-400">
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
            <div className="min-w-0 border-t md:border-t-0 md:border-l border-[var(--border-color)] pt-4 md:pt-0 md:pl-5">
              <h3 className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-2">Ceny na trhu</h3>
              {ownSales.length > 0 && (
                <div className="mb-3 text-[11px] text-[var(--text-muted)]">
                  <span className="text-[var(--text-faint)]">Moje prodeje: </span>
                  {ownSales.map(o => `#${o.id} ${o.prodano_mena === 'EUR' ? eur(o.cena) : kc(o.cena)}`).join(' · ')}
                </div>
              )}
              {!prices && (
                <button type="button" onClick={() => loadPrices()} disabled={pricesBusy}
                  className="h-9 px-3 border border-[var(--border-strong)] text-[10px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 flex items-center gap-2 disabled:opacity-50">
                  {pricesBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5 text-blue-400" />} Inzeráty na eBay.de pro „{q.trim()}“
                </button>
              )}
              {pricesError && <p className="mt-2 text-[11px] text-red-400">{pricesError}</p>}
              {prices && <PricePanel data={prices} onRefresh={() => loadPrices(true)} busy={pricesBusy}
                watched={!!watch?.rows.some(r => r.dotaz === prices.stats.dotaz)} onWatch={() => watchAction({ action: 'add', q: prices.stats.dotaz })} />}
              <a href={`https://aukro.cz/vysledky-vyhledavani?text=${encodeURIComponent(q.trim())}`} target="_blank" rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)]">
                Hledat na Aukru <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </section>
      )}

      {briefError && <p className="text-xs text-red-400">{briefError}</p>}

      {/* DVA SLOUPCE, dole zarovnané (poslední karta v každém sloupci se natáhne) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 short:gap-3 items-stretch">
        {/* LEVÝ: co udělat dnes + trh */}
        <div className="flex flex-col gap-4 sm:gap-6 short:gap-3 min-w-0">
          {/* DNES */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}><Clock className="w-4 h-4 text-amber-500" /> Dnes {brief && <span className="text-[var(--text-faint)] font-normal">· {brief.items.length}</span>}</h2>
              {brief?.snoozed ? <span className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]">{brief.snoozed} odloženo na zítra</span> : null}
            </div>
            {!brief ? <p className="p-5 text-[10px] uppercase tracking-widest text-[var(--text-faint)]">Načítám…</p>
              : brief.items.length === 0 ? (
                <p className="p-5 text-[11px] text-emerald-500 flex items-center gap-2"><Check className="w-4 h-4" /> Dnes nic nečeká. Můžete se věnovat práci na ponku.</p>
              ) : (
                <ul className="divide-y divide-[var(--border-color)] max-h-[26rem] overflow-y-auto no-scrollbar">
                  {brief.items.map(i => {
                    const t = TONE[i.tone];
                    return (
                      <li key={i.key} className="flex items-stretch gap-3 pr-3 sm:pr-4">
                        <span className={`w-1 flex-shrink-0 ${t.bar}`} aria-hidden />
                        <t.icon className={`w-4 h-4 mt-3 flex-shrink-0 ${t.cls}`} aria-hidden />
                        <div className="min-w-0 flex-1 py-2.5">
                          <p className="text-[12px] font-semibold text-[var(--text-main)] leading-snug">{i.title}</p>
                          {i.detail && <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{i.detail}</p>}
                          {i.links && (
                            <div className="flex flex-wrap gap-1.5 mt-1.5">
                              {i.links.map(l => <Link key={l.href} href={l.href} className="h-6 px-2 border border-[var(--border-strong)] text-[10px] font-mono text-[var(--text-main)] hover:border-blue-500 flex items-center">{l.label}</Link>)}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {i.href && (
                            <Link href={i.href} className="h-8 px-2.5 border border-[var(--border-strong)] text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 flex items-center gap-1">
                              {i.hrefLabel || 'Otevřít'} <ArrowRight className="w-3 h-3" />
                            </Link>
                          )}
                          <button type="button" onClick={() => snooze(i.key)} title="Odložit do zítřejšího rána"
                            className="h-8 px-1.5 text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)]">Zítra</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
          </section>

          {/* TRH */}
          <section className={`${card} flex-1 flex flex-col`}>
            <div className={head}>
              <h2 className={h2}><Globe className="w-4 h-4 text-blue-400" /> Trh · co se vyplatí</h2>
              <button type="button" onClick={() => watchAction({ action: 'refresh' })} disabled={watchBusy}
                title="Načíst znovu modely starší ~20 h (jinak se obnovují samy jednou denně)"
                className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)] flex items-center gap-1.5 disabled:opacity-50">
                <RefreshCw className={`w-3 h-3 ${watchBusy || watch?.busy ? 'animate-spin' : ''}`} />
                {watchUpdated ? `eBay.de · ${watchUpdated}` : 'Načíst'}
              </button>
            </div>

            {/* Předpoklady */}
            {watch && (
              <div className="px-4 sm:px-5 py-3 border-b border-[var(--border-color)] grid grid-cols-3 gap-2">
                {([['servis', 'Servis / kus', 'Kč'], ['poplatkyPct', 'Poplatky', '%'], ['cilZisk', 'Chci vydělat', 'Kč']] as const).map(([k, label, unit]) => (
                  <label key={k} className="min-w-0" title="Vaše předpoklady pro výpočet — uloží se po opuštění pole">
                    <span className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] mb-1 truncate">{label}</span>
                    <span className="relative block">
                      <input type="number" inputMode="numeric" min={0} defaultValue={watch.assume[k]} key={`${k}-${watch.assume[k]}`}
                        onBlur={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== watch.assume[k]) watchAction({ action: 'assume', [k]: v }); }}
                        className="w-full h-8 pl-2 pr-7 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[12px] font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500" />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-faint)] pointer-events-none">{unit}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}

            <div className="flex-1">
              {!watch ? <p className="p-5 text-[10px] uppercase tracking-widest text-[var(--text-faint)]">Načítám…</p>
                : watch.rows.length === 0 ? <p className="p-5 text-[11px] text-[var(--text-faint)]">Nic nesledujete — přidejte model níže.</p> : (
                  <ul className="divide-y divide-[var(--border-color)]">
                    {watch.rows.map(r => <WatchItem key={r.dotaz} r={r} onRemove={() => watchAction({ action: 'remove', q: r.dotaz })} />)}
                  </ul>
                )}
            </div>

            {/* Přidat model */}
            <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-color)] space-y-2">
              <form onSubmit={e => { e.preventDefault(); if (newWatch.trim().length >= 2) { watchAction({ action: 'add', q: newWatch }); setNewWatch(''); } }} className="flex gap-2">
                <input value={newWatch} onChange={e => setNewWatch(e.target.value)} aria-label="Sledovat model" placeholder="Sledovat model (např. poljot sturmanskie)"
                  className="flex-1 min-w-0 h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[11px] text-[var(--text-main)] focus:outline-none focus:border-blue-500 placeholder:text-[var(--text-faint)]" />
                <button type="submit" disabled={watchBusy || newWatch.trim().length < 2} className="h-8 px-3 border border-[var(--border-strong)] text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-main)] hover:border-blue-500 flex items-center gap-1 disabled:opacity-40">
                  <Plus className="w-3 h-3" /> Přidat
                </button>
              </form>
              {watch && watch.suggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Tipy:</span>
                  {watch.suggestions.slice(0, 6).map(sg => (
                    <button key={sg} type="button" disabled={watchBusy} onClick={() => watchAction({ action: 'add', q: sg })}
                      className="h-6 px-2 border border-dashed border-[var(--border-strong)] text-[10px] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-blue-500 disabled:opacity-40">+ {sg}</button>
                  ))}
                </div>
              )}
              {watchError && <p className="text-[10.5px] text-red-400">{watchError}</p>}
              <p className="text-[9.5px] leading-snug text-[var(--text-faint)]">
                Prodej = medián inzerovaných pevných cen na eBay.de (ne skutečné prodeje, bez poštovného). Nákup = vaše zapsané nákupní ceny, jinak levná čtvrtina eBay. Max. nákup = medián − poplatky − servis − co chcete vydělat. Obnovuje se samo 1× denně.
              </p>
            </div>

            {/* Nákupní poradce */}
            <div className="border-t border-[var(--border-strong)]">
              <button type="button" onClick={() => setCopilotOpen(o => !o)} className={`${head} w-full text-left border-b-0`}>
                <span className={h2}><Sparkles className="w-4 h-4 text-blue-400" /> Nákupní poradce · vložte inzerát</span>
                <ChevronDown className={`w-4 h-4 text-[var(--text-faint)] transition-transform ${copilotOpen ? 'rotate-180' : ''}`} />
              </button>
              {copilotOpen && (
                <div className="p-4 sm:p-5 space-y-3 border-t border-[var(--border-color)]">
                  <p className="text-[11px] text-[var(--text-muted)]">Gemini projde text inzerátu proti vašim skutečným nákupům a prodejům a načteným cenám z eBay: varovné signály, maximální nákupní cena jako vzorec a zpráva prodejci. Stojí 1 dotaz z denního limitu.</p>
                  <textarea value={listing} onChange={e => setListing(e.target.value)} rows={5} aria-label="Text inzerátu" placeholder="Vložte text inzerátu (Aukro, Bazoš, eBay…)"
                    className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 resize-y" />
                  <button type="button" onClick={runCopilot} disabled={copilotBusy || listing.trim().length < 20}
                    className="h-9 px-4 bg-blue-600 hover:bg-blue-500 text-white text-[10px] uppercase tracking-widest font-semibold flex items-center gap-2 disabled:opacity-50">
                    {copilotBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Posoudit inzerát
                  </button>
                  {copilot && <div className="p-3 border border-[var(--border-color)] bg-[var(--bg-main)] text-[12px] leading-relaxed text-[var(--text-main)] whitespace-pre-wrap">{copilot}</div>}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* PRAVÝ: cesta k úspěchu + na prodej + výsledky */}
        <div className="flex flex-col gap-4 sm:gap-6 short:gap-3 min-w-0">
          {/* CESTA K ÚSPĚCHU */}
          <section className={card}>
            <div className={head}>
              <h2 className={h2}><Flag className="w-4 h-4 text-emerald-400" /> Cesta k úspěchu</h2>
              {brief && <span className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)]">
                {brief.roadmap.filter(s => s.done).length}/{brief.roadmap.length} etap
              </span>}
            </div>
            {!brief ? <p className="p-5 text-[10px] uppercase tracking-widest text-[var(--text-faint)]">Načítám…</p> : (
              <ol className="p-3 sm:p-4 space-y-1">
                {brief.roadmap.map((s, idx) => {
                  const current = brief.roadmap.findIndex(x => !x.done) === idx;
                  const open = openStage === s.key || (openStage === null && current);
                  return (
                    <li key={s.key} className={`border ${current ? 'border-emerald-500/40 bg-emerald-500/[0.04]' : 'border-transparent'}`}>
                      <button type="button" onClick={() => setOpenStage(open ? '' : s.key)} className="w-full flex items-center gap-3 px-2.5 py-2 text-left">
                        <span className={`w-6 h-6 flex-shrink-0 rounded-full flex items-center justify-center text-[10px] font-mono border ${
                          s.done ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-500' : current ? 'border-emerald-500 text-emerald-500' : 'border-[var(--border-strong)] text-[var(--text-faint)]'}`}>
                          {s.done ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-[11.5px] font-semibold uppercase tracking-wider ${s.done || current ? 'text-[var(--text-main)]' : 'text-[var(--text-muted)]'}`}>
                            {s.title}{current && <span className="ml-2 text-[9px] text-emerald-500 tracking-widest">teď</span>}
                          </span>
                          <span className="block text-[10px] text-[var(--text-faint)] truncate">{s.metric}</span>
                        </span>
                        <span className="w-16 h-1 bg-[var(--border-color)] flex-shrink-0 overflow-hidden" title={`${Math.round(s.progress * 100)} %`}>
                          <span className={`block h-full ${s.done ? 'bg-emerald-500' : 'bg-emerald-500/60'}`} style={{ width: `${Math.round(Math.max(0, Math.min(1, s.progress)) * 100)}%` }} />
                        </span>
                      </button>
                      {open && (
                        <div className="px-2.5 pb-3 pl-11 space-y-2">
                          <p className="text-[11px] text-[var(--text-main)] leading-snug"><span className="text-[var(--text-faint)]">Cíl: </span>{s.goal}</p>
                          <p className="text-[10.5px] text-[var(--text-muted)] leading-snug">{s.why}</p>
                          {s.steps.length > 0 && (
                            <ul className="space-y-1">
                              {s.steps.map((st, i) => (
                                <li key={i} className="text-[11px] leading-snug">
                                  {st.href ? (
                                    <Link href={st.href} className="flex items-start gap-1.5 text-[var(--text-main)] hover:text-blue-400">
                                      <ArrowRight className="w-3 h-3 mt-0.5 flex-shrink-0 text-emerald-500" /> {st.text}
                                    </Link>
                                  ) : (
                                    <span className="flex items-start gap-1.5 text-[var(--text-muted)]"><CircleDot className="w-3 h-3 mt-0.5 flex-shrink-0 text-[var(--text-faint)]" /> {st.text}</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {/* NA PRODEJ */}
          <section className={card}>
            <div className={head}><h2 className={h2}><Watch className="w-4 h-4 text-purple-400" /> Na prodej</h2>
              {brief && brief.forSale.length > 0 && (
                <span className="text-[10px] font-mono text-[var(--text-muted)]" title="Nákup + díly + ostatní náklady kusů na prodej">
                  {brief.forSale.every(r => r.costKnown) ? `vázáno ${kc(brief.forSale.reduce((a, r) => a + (r.costCzk ?? 0), 0))}` : 'vázáno ? (chybí nákup)'}
                </span>
              )}
            </div>
            {!brief ? null : brief.forSale.length === 0 ? <p className="p-5 text-[11px] text-[var(--text-faint)]">Nic není na prodej.</p> : (
              <ul className="divide-y divide-[var(--border-color)]">
                {brief.forSale.map(r => (
                  <li key={r.id}>
                    <Link href={`/orders/${r.id}`} className="flex items-center gap-3 px-4 sm:px-5 py-2.5 hover:bg-[var(--bg-hover)] group">
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-semibold text-[var(--text-main)] truncate group-hover:text-blue-400">{r.title}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          <Chip on={r.channels.web} warn={!r.channels.webPhoto}>{r.channels.webPhoto ? 'web' : 'web bez fotky'}</Chip>
                          <Chip on={r.channels.ebay}>eBay</Chip>
                          <Chip on={r.channels.aukro}>Aukro</Chip>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-[12px] font-mono text-[var(--text-main)]">{kc(r.askCzk)}</p>
                        <p className="text-[10px] text-[var(--text-faint)]">{r.costKnown ? `náklad ${kc(r.costCzk)}` : 'nákup chybí'}</p>
                      </div>
                      <span className={`w-14 text-center text-[10px] font-mono py-1 border flex-shrink-0 ${
                        r.days == null ? 'border-[var(--border-color)] text-[var(--text-faint)]'
                        : r.days >= 60 ? 'border-amber-500/50 text-amber-500 bg-amber-500/10' : 'border-[var(--border-color)] text-[var(--text-muted)]'}`}
                        title={r.since ? `Na prodej od ${date(r.since)}` : 'Datum vystavení chybí'}>
                        {r.days == null ? '—' : `${r.days} d`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* VÝSLEDKY */}
          <section className={`${card} flex-1`}>
            <div className={head}><h2 className={h2}><TrendingUp className="w-4 h-4 text-emerald-400" /> Výsledky prodejů</h2></div>
            {!brief ? null : (
              <div className="p-4 sm:p-5 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Tile label="Prodáno" value={String(brief.totals.count)} />
                  <Tile label="Zisk celkem" value={brief.totals.count ? kc(brief.totals.marginCzk) : '—'} tone={brief.totals.marginCzk >= 0 ? 'ok' : 'bad'} />
                  <Tile label="Zisk na kus" value={kc(brief.totals.avgMarginCzk)} />
                  <Tile label="Dní do prodeje" value={brief.totals.avgDays == null ? '—' : String(Math.round(brief.totals.avgDays))} hint="od přijetí do prodeje" />
                </div>
                {brief.totals.incomplete > 0 && (
                  <p className="text-[10.5px] text-amber-500">{brief.totals.incomplete}× prodej bez úplných čísel — do součtů se nepočítá (viz Cesta → Znát svá čísla).</p>
                )}
                {brief.sold.length > 0 && (
                  <ul className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)]">
                    {brief.sold.slice(0, 8).map(s => (
                      <li key={s.id}>
                        <Link href={`/orders/${s.id}?tab=market`} className="flex items-center gap-3 py-2 group">
                          <div className="min-w-0 flex-1">
                            <p className="text-[11.5px] font-semibold text-[var(--text-main)] truncate group-hover:text-blue-400">{s.title}</p>
                            <p className="text-[10px] text-[var(--text-faint)]">{[date(s.soldAt), s.kanal && KANAL[s.kanal], s.days != null && `${s.days} dní`].filter(Boolean).join(' · ')}</p>
                          </div>
                          {s.marginCzk != null ? (
                            <div className="text-right flex-shrink-0">
                              <p className={`text-[12px] font-mono ${s.marginCzk >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>{s.marginCzk >= 0 ? '+' : ''}{kc(s.marginCzk)}</p>
                              <p className="text-[10px] text-[var(--text-faint)]">{s.marginPct != null ? `${Math.round(s.marginPct)} %` : ''}</p>
                            </div>
                          ) : <span className="text-[10px] text-amber-500 flex-shrink-0 text-right">chybí: {s.missing.join(', ')}</span>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-[11px] text-[var(--text-muted)]">
                  Servis za posledních 90 dní: <span className="font-mono text-[var(--text-main)]">{kc(brief.repairs90.revenueCzk)}</span> · {brief.repairs90.count} {brief.repairs90.count === 1 ? 'zakázka' : brief.repairs90.count < 5 && brief.repairs90.count > 0 ? 'zakázky' : 'zakázek'}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

const VERDICT: Record<WatchRow['verdict'], string> = {
  'vyplatí se': 'border-emerald-500/50 text-emerald-500 bg-emerald-500/10',
  'na hraně': 'border-amber-500/50 text-amber-500 bg-amber-500/10',
  'nevyplatí se': 'border-red-500/40 text-red-400 bg-red-500/10',
  'málo dat': 'border-[var(--border-strong)] text-[var(--text-faint)]',
  'čeká na data': 'border-[var(--border-strong)] text-[var(--text-faint)]',
};

function WatchItem({ r, onRemove }: { r: WatchRow; onRemove: () => void }) {
  const cap = r.dotaz.replace(/(^|\s)\S/g, c => c.toUpperCase());
  return (
    <li className="px-4 sm:px-5 py-3 group">
      <div className="flex items-center gap-2">
        <p className="text-[12px] font-semibold text-[var(--text-main)] truncate">{cap}</p>
        <span className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 border flex-shrink-0 ${VERDICT[r.verdict]}`}>{r.verdict}</span>
        {r.trendPct != null && Math.abs(r.trendPct) >= 1 && (
          <span className={`text-[10px] font-mono flex-shrink-0 ${r.trendPct > 0 ? 'text-emerald-500' : 'text-red-400'}`} title={`Medián proti stavu před ${r.trendDays} dny`}>
            {r.trendPct > 0 ? '▲' : '▼'} {Math.abs(Math.round(r.trendPct))} %
          </span>
        )}
        <span className="flex-1" />
        <a href={`https://www.ebay.de/sch/i.html?_nkw=${encodeURIComponent(r.dotaz)}&_sacat=31387`} target="_blank" rel="noreferrer" aria-label="Otevřít hledání na eBay.de" title="Otevřít hledání na eBay.de"
          className="min-w-6 min-h-6 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)]"><ExternalLink className="w-3 h-3" /></a>
        <button type="button" onClick={onRemove} aria-label="Přestat sledovat" title="Přestat sledovat" className="min-w-6 min-h-6 flex items-center justify-center text-[var(--text-faint)] hover:text-red-400 "><X className="w-3.5 h-3.5" /></button>
      </div>

      {r.verdict === 'čeká na data' ? (
        <p className="text-[10.5px] text-[var(--text-faint)] mt-1">Ceny se načtou při příští obnově (do hodiny), nebo klikněte nahoře na obnovení.</p>
      ) : r.listings === 0 ? (
        <p className="text-[10.5px] text-[var(--text-faint)] mt-1">Na eBay.de teď není žádný inzerát s tímto názvem — sledujte obecnější dotaz (třeba jen značku).</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 mt-2">
          <Stat label="Prodává se za" value={r.listings >= 5 ? kc(r.medianCzk) : '—'} sub={r.listings >= 10 && r.p25Czk != null ? `běžně ${short(r.p25Czk)}–${short(r.p75Czk)}` : `${r.listings} inzerátů`} />
          <Stat label="Max. nákup" value={r.maxBuyCzk != null && r.maxBuyCzk > 0 ? kc(r.maxBuyCzk) : r.maxBuyCzk != null ? 'nevyjde' : '—'} tone={r.maxBuyCzk != null && r.maxBuyCzk <= 0 ? 'bad' : undefined} sub="ať vám zbyde cíl" />
          <Stat label="Zbyde" value={r.roomCzk != null ? `${r.roomCzk >= 0 ? '+' : ''}${kc(r.roomCzk)}` : '—'} tone={r.roomCzk == null ? undefined : r.roomCzk >= 0 ? 'ok' : 'bad'} sub={r.buyRefSource ? `při nákupu ${short(r.buyRefCzk)} (${r.buyRefSource})` : 'chybí nákupní cena'} />
        </div>
      )}

      {r.deals.length > 0 && (
        <div className="mt-2 space-y-1">
          <p className="text-[9px] uppercase tracking-widest text-emerald-500">Teď na eBay pod max. nákupem</p>
          {r.deals.map(d => (
            <a key={d.url} href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)] hover:text-blue-400">
              <span className="truncate flex-1">{d.title}</span>
              <span className="font-mono text-[var(--text-main)] flex-shrink-0">{d.priceEur.toLocaleString('cs-CZ')} €{d.shipEur ? ` + ${d.shipEur.toLocaleString('cs-CZ')} €` : ''} ≈ {kc(d.totalCzk)}</span>
              {d.auction && <span className="text-[9px] uppercase text-amber-500 flex-shrink-0" title="Aukce — cena ještě poroste">aukce</span>}
            </a>
          ))}
        </div>
      )}

      {(r.own.bought > 0 || r.own.sold > 0 || r.own.forSale.length > 0) && (
        <p className="mt-2 text-[10.5px] text-[var(--text-muted)]">
          <span className="text-[var(--text-faint)]">Vaše: </span>
          {[
            r.own.bought > 0 && `${r.own.bought}× koupeno za ø ${kc(r.own.avgBuyCzk)}`,
            r.own.sold > 0 && `${r.own.sold}× prodáno, ø ${r.own.avgMarginCzk != null && r.own.avgMarginCzk >= 0 ? '+' : ''}${kc(r.own.avgMarginCzk)}`,
            ...r.own.forSale.map(f => `#${f.id} na prodej za ${kc(f.askCzk)}`),
          ].filter(Boolean).join(' · ')}
        </p>
      )}
    </li>
  );
}

const short = (n: number | null | undefined) => (n == null ? '—' : n >= 10000 ? `${Math.round(n / 1000)} tis.` : `${Math.round(n).toLocaleString('cs-CZ')}`);

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="min-w-0">
      <p className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] truncate">{label}</p>
      <p className={`text-[12.5px] font-mono mt-0.5 ${tone === 'ok' ? 'text-emerald-500' : tone === 'bad' ? 'text-red-400' : 'text-[var(--text-main)]'}`}>{value}</p>
      {sub && <p className="text-[9.5px] text-[var(--text-faint)] leading-tight mt-0.5 line-clamp-2">{sub}</p>}
    </div>
  );
}

function ResultGroup({ icon: Icon, title, empty, children }: { icon: typeof Watch; title: string; empty: string; children: React.ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div>
      <h3 className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-1 flex items-center gap-1.5"><Icon className="w-3 h-3" /> {title}</h3>
      {has ? <div className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)]">{children}</div>
        : empty ? <p className="text-[11px] text-[var(--text-faint)] py-1">{empty}</p> : null}
    </div>
  );
}

function Chip({ on, warn, children }: { on: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <span className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 border ${
      !on ? 'border-[var(--border-color)] text-[var(--text-faint)] line-through opacity-60'
      : warn ? 'border-amber-500/50 text-amber-500' : 'border-emerald-500/40 text-emerald-500'}`}>{children}</span>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="border border-[var(--border-color)] bg-[var(--bg-main)] p-2.5" title={hint}>
      <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] truncate">{label}</p>
      <p className={`text-[14px] font-mono mt-1 ${tone === 'ok' ? 'text-emerald-500' : tone === 'bad' ? 'text-red-400' : 'text-[var(--text-main)]'}`}>{value}</p>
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
  return (
    <div className="space-y-2.5">
      <div className="border border-[var(--border-color)] bg-[var(--bg-main)] p-3">
        {s.pocet < 5 ? (
          <p className="text-[12px] text-amber-500">Málo dat: jen {s.pocet} použitelných inzerátů — medián by nic neříkal.</p>
        ) : s.median_eur != null && s.p25_eur != null ? (
          <p className="text-[12px] text-[var(--text-main)]">Medián <b className="font-mono">{eur(s.median_eur)}</b>{toKc(s.median_eur)} · běžně {eur(s.p25_eur)}–{eur(s.p75_eur)}</p>
        ) : (
          <p className="text-[12px] text-[var(--text-main)]">Medián <b className="font-mono">{eur(s.median_eur)}</b>{toKc(s.median_eur)} · rozpětí {eur(s.min_eur)}–{eur(s.max_eur)}</p>
        )}
        <p className="text-[10px] text-[var(--text-faint)] mt-1">
          {s.pocet} z {s.celkem} inzerátů (bez quartz, dílů a mých; max. 3 od jednoho prodejce) · inzerované ceny bez poštovného, ne prodejní · {s.fromCache ? 'uloženo' : 'načteno'} {new Date(s.vytvoreno).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}
          {prev && s.median_eur != null && ` · minule ${eur(prev.median_eur)}`}
        </p>
      </div>
      <ul className="divide-y divide-[var(--border-color)]">
        {near.map(v => (
          <li key={v.url}>
            <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1.5 text-[11px] hover:text-blue-400 text-[var(--text-muted)]">
              <span className="truncate flex-1">{v.title}</span>
              <span className="font-mono text-[var(--text-main)] flex-shrink-0">{v.price.toLocaleString('cs-CZ')} {v.currency === 'EUR' ? '€' : v.currency}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={onRefresh} disabled={busy} className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)] flex items-center gap-1.5 disabled:opacity-50">
          <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Načíst znovu z eBay
        </button>
        {watched ? <span className="text-[9.5px] uppercase tracking-widest text-emerald-500 flex items-center gap-1.5"><Check className="w-3 h-3" /> Sledováno v Trhu</span> : (
          <button type="button" onClick={onWatch} className="text-[9.5px] uppercase tracking-widest text-blue-400 hover:text-blue-300 flex items-center gap-1.5">
            <Eye className="w-3 h-3" /> Sledovat denně
          </button>
        )}
      </div>
    </div>
  );
}
