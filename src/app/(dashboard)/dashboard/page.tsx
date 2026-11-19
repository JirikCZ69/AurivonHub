'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Clock, AlertCircle, LayoutDashboard, Plus, Printer, CheckCircle } from 'lucide-react';

const getStatusBadgeStyle = (stav: string | null | undefined) => {
  const s = stav?.replace('Prodáno', 'Prodano') || 'Přijato';
  switch (s) {
    case 'Hotovo':
      return 'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-400/70 dark:border-emerald-500/40 hover:bg-emerald-100 dark:hover:bg-emerald-500/30';
    case 'Opravuje se':
      return 'bg-blue-100/90 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-400/70 dark:border-blue-500/40 hover:bg-blue-100 dark:hover:bg-blue-500/30';
    case 'Diagnostika':
      return 'bg-amber-100/90 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-400/70 dark:border-amber-500/40 hover:bg-amber-100 dark:hover:bg-amber-500/30';
    case 'Čeká na díly':
      return 'bg-rose-100/90 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300 border-rose-400/70 dark:border-rose-500/40 hover:bg-rose-100 dark:hover:bg-rose-500/30';
    case 'Seřizování':
      return 'bg-cyan-100/90 dark:bg-cyan-500/20 text-cyan-800 dark:text-cyan-300 border-cyan-400/70 dark:border-cyan-500/40 hover:bg-cyan-100 dark:hover:bg-cyan-500/30';
    case 'Na prodej':
      return 'bg-purple-100/90 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300 border-purple-400/70 dark:border-purple-500/40 hover:bg-purple-100 dark:hover:bg-purple-500/30';
    case 'Prodano':
      return 'bg-slate-200/90 dark:bg-slate-800/60 text-slate-700 dark:text-slate-400 border-slate-350 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800/80';
    case 'Přijato':
    default:
      return 'bg-slate-100 dark:bg-slate-800/50 text-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-800/70';
  }
};

type DashboardStats = {
  monthlyProfit?: number; revenue?: number; expenses?: number; activeOrders?: number;
  lowStockParts?: { id: number; nazev: string; skladem: number; min_limit: number | null }[];
  ordersMissingParts?: { id: number; znacka: string | null; model: string | null; chybejici_dily: string | null }[];
};
type RecentOrder = { id: number; stav: string; znacka?: string | null; model?: string | null; zakaznik?: { jmeno?: string | null } | null };

export default function DashboardPage() {
  
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentOrders, setRecentOrders] = useState<RecentOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [recentProtocol, setRecentProtocol] = useState<{ id: number; title?: string; timeRemaining: number } | null>(null);
  const [restockingId, setRestockingId] = useState<number | null>(null);
  const [statusError, setStatusError] = useState('');
  const [alerts, setAlerts] = useState<{ id: number; type: string; title: string; message: string }[]>([]);

  useEffect(() => {
    fetch('/api/market/alerts')
      .then(r => (r.ok ? r.json() : []))
      .then(d => Array.isArray(d) && setAlerts(d.filter((a: { type: string }) => a.type === 'warning')))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const checkProtocol = () => {
      const rp = localStorage.getItem('recentProtocol');
      if (rp) {
        try {
          const parsed = JSON.parse(rp);
          const elapsed = Date.now() - parsed.time;
          if (elapsed < 60000) {
            setRecentProtocol({ 
              id: parsed.id, 
              title: parsed.title,
              timeRemaining: Math.ceil((60000 - elapsed) / 1000) 
            });
          } else {
            setRecentProtocol(null);
            localStorage.removeItem('recentProtocol');
          }
        } catch {
          setRecentProtocol(null);
        }
      } else {
        setRecentProtocol(null);
      }
    };
    checkProtocol();
    const iv = setInterval(checkProtocol, 1000);
    return () => clearInterval(iv);
  }, []);


  const handleRestock = async (id: number) => {
    if (restockingId) return;
    const qty = prompt("Kolik kusů bylo dokoupeno?");
    if (!qty || isNaN(parseInt(qty))) return;
    setRestockingId(id);
    try {
      const res = await fetch(`/api/parts/${id}`, { 
        method: "PUT", 
        headers: { "Content-Type": "application/json" }, 
        body: JSON.stringify({ addedQty: qty }) 
      });
      if (res.ok) {
        const statsRes = await fetch("/api/stats");
        if (statsRes.ok) {
          const data = await statsRes.json();
          setStats(data);
        }
      }
    } catch(e) {
      console.error(e);
    } finally {
      setRestockingId(null);
    }
  };

  useEffect(() => {
    let isMounted = true;
    Promise.all([
      fetch('/api/stats').then(res => res.ok ? res.json() : null),
      fetch('/api/orders').then(res => res.ok ? res.json() : [])
    ]).then(([statsData, ordersData]) => {
      if (!isMounted) return;
      if (statsData) setStats(statsData);
      if (Array.isArray(ordersData)) {
        setRecentOrders(ordersData.slice(0, 5));
      }
      setLoading(false);
    }).catch(() => {
      if (isMounted) setLoading(false);
    });

    return () => { isMounted = false; };
  }, []);

  const handleStatusChange = async (orderId: number, newStav: string) => {
    const previous = recentOrders.find(o => o.id === orderId)?.stav;
    setStatusError('');
    setRecentOrders(prev => prev.map(o => o.id === orderId ? { ...o, stav: newStav } : o));
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stav: newStav })
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Změna stavu selhala');
      }
    } catch (e) {
      // Vrátit původní stav — UI nesmí ukazovat něco, co se neuložilo.
      setRecentOrders(prev => prev.map(o => o.id === orderId ? { ...o, stav: previous ?? o.stav } : o));
      setStatusError(`Zakázka #${orderId}: ${e instanceof Error ? e.message : 'Změna stavu selhala'}`);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-6xl mx-auto space-y-4 sm:space-y-6 pb-16 lg:pb-6 lg:h-full lg:flex lg:flex-col lg:space-y-0 lg:gap-5">
      {/* Page Header - Unified Swiss Atelier Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4 lg:flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <LayoutDashboard className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <Link 
            href="/orders/new"
            className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nová Zakázka</span>
          </Link>
        </div>
      </div>

      {statusError && (
        <div role="alert" className="p-3 border border-red-500/40 bg-red-500/10 text-red-500 dark:text-red-300 text-xs flex items-start justify-between gap-3">
          <span>{statusError}</span>
          <button type="button" onClick={() => setStatusError('')} aria-label="Zavřít" className="flex-shrink-0 hover:opacity-70">✕</button>
        </div>
      )}

      {/* KPI KARTY */}
      <div className="grid grid-cols-2 lg:grid-cols-4 short:grid-cols-4 gap-2.5 sm:gap-4 short:gap-2 lg:flex-shrink-0">
        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate" title="Tržby minus náklady uzavřených zakázek za posledních 30 dní">Zisk · 30 d</span>
            <ArrowUpRight className="w-3.5 h-3.5 flex-shrink-0 text-emerald-400" />
          </div>
          <div className={`text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium truncate mt-1 ${(stats?.monthlyProfit ?? 0) < 0 ? 'text-red-400' : 'text-[var(--text-main)]'}`}>
            {loading ? '--' : `${stats?.monthlyProfit?.toLocaleString('cs-CZ') || 0} Kč`}
          </div>
        </div>
        
        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate" title="Tržby z uzavřených zakázek (Hotovo, Prodáno) za posledních 30 dní">Obrat · 30 d</span>
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-[var(--text-main)] truncate mt-1">
            {loading ? '--' : `${stats?.revenue?.toLocaleString('cs-CZ') || 0} Kč`}
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate" title="Díly a ostatní náklady uzavřených zakázek za posledních 30 dní">Náklady · 30 d</span>
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-red-400/90 truncate mt-1">
            {loading ? '--' : `${stats?.expenses?.toLocaleString('cs-CZ') || 0} Kč`}
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate" title="Zakázky, které ještě nejsou hotové ani prodané">Na ponku</span>
            <Clock className="w-3.5 h-3.5 flex-shrink-0 text-[var(--text-muted)]" />
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-[var(--text-main)] truncate mt-1">
            {loading ? '--' : stats?.activeOrders || 0}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 short:grid-cols-5 gap-8 lg:gap-6 short:gap-3 lg:flex-1 lg:min-h-0">
        
        {/* NÁKUPNÍ POŽADAVKY */}
        <div className="lg:col-span-1 short:col-span-2 border border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden rounded-none shadow-sm lg:flex lg:flex-col lg:min-h-0">
          <div className="p-5 short:p-3 border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
            <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-500" /> Potřeba dokoupit
            </h2>
          </div>
          
          <div className="p-5 short:p-3 space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto no-scrollbar">
            {loading ? (
               <div className="text-[10px] text-[var(--text-faint)] uppercase tracking-widest">Načítám...</div>
            ) : (
              <div className="space-y-6">
                {/* INVENTÁŘ */}
                <div>
                  <h3 className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-3 border-b border-[var(--border-strong)]  pb-1">Zásoby pod limitem</h3>
                  {stats?.lowStockParts?.length ? stats.lowStockParts.map((part) => (
                    <div key={part.id} className="border border-[var(--border-strong)]  bg-[var(--bg-card)]  p-4 mb-3 transition-colors">
                      <h4 className="text-[11px] font-semibold text-[var(--text-main)]  uppercase tracking-widest">{part.nazev}</h4>
                      <div className="flex justify-between mt-2 text-[10px] text-[var(--text-faint)]  tracking-widest">
                        <span>Sklad: <strong className="text-red-500 dark:text-red-400">{part.skladem}</strong> • min. {part.min_limit}</span>
                      </div>
                      <button 
                        onClick={() => handleRestock(part.id)} 
                        disabled={restockingId === part.id}
                        className="mt-4 w-full py-2 bg-blue-950/20 border border-blue-900/50 text-blue-400 text-[9px] uppercase tracking-widest hover:bg-blue-600 hover:text-white transition-colors disabled:opacity-50"
                      >
                        {restockingId === part.id ? 'Ukládám...' : 'Dokoupeno do skladu'}
                      </button>
                    </div>
                  )) : (
                    <div className="text-[10px] text-[var(--text-faint)] uppercase tracking-widest">Všechny zásoby OK.</div>
                  )}
                </div>

                {/* ZAKÁZKY */}
                <div>
                  <h3 className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)] mb-3 border-b border-[var(--border-strong)]  pb-1">Chybí pro zakázky</h3>
                  {stats?.ordersMissingParts?.length ? stats.ordersMissingParts.map((order) => (
                    <div key={order.id} className="border border-[var(--border-strong)]  bg-[var(--bg-card)]  p-4 mb-3 transition-colors">
                      <h4 className="text-[11px] font-semibold text-[var(--text-main)]  uppercase tracking-widest mb-1">{order.znacka} {order.model}</h4>
                      <p className="text-[10px] text-red-500 dark:text-red-400 tracking-widest font-mono mb-3">{order.chybejici_dily}</p>
                      <Link href={`/orders/${order.id}`} className="block text-center w-full py-2 border border-[var(--border-strong)]  text-[var(--text-muted)]  text-[9px] uppercase tracking-widest hover:bg-[var(--bg-main)]  transition-colors">
                        Otevřít zakázku
                      </Link>
                    </div>
                  )) : (
                    <div className="text-[10px] text-[var(--text-faint)] uppercase tracking-widest">Žádné chybějící díly.</div>
                  )}
                </div>
              </div>
            )}
          </div>
</div>

        {/* POSLEDNÍ ZAKÁZKY */}
        
        {recentProtocol ? (
          <div className="lg:col-span-2 short:col-span-3 border border-emerald-400/50 dark:border-emerald-600/40 bg-emerald-500/10 dark:bg-emerald-950/25 p-6 sm:p-8 flex flex-col items-center justify-center text-center relative overflow-hidden rounded-none shadow-sm animate-in fade-in zoom-in-95 duration-300 lg:min-h-0 lg:overflow-y-auto no-scrollbar">
            <div className="w-14 h-14 sm:w-16 sm:h-16 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mb-4">
              <CheckCircle className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400 font-semibold mb-1">
              Servisní protokol vystaven
            </div>
            <h2 className="text-base sm:text-xl font-light tracking-[0.15em] uppercase text-[var(--text-main)] mb-2">
              {recentProtocol.title || `Zakázka #${recentProtocol.id}`}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-faint)] max-w-md mb-6 font-mono">
              Zakázka je dokončená a servisní protokol je připravený. Vyberte jazyk — otevře se rovnou k tisku.
            </p>
            
            <div className="text-[9px] font-mono uppercase tracking-[0.2em] text-[var(--text-faint)] mb-2">
              Vytisknout v jazyce
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {([['cs', 'Čeština'], ['en', 'English']] as const).map(([lang, label]) => (
                <button
                  key={lang}
                  onClick={() => window.open(`/api/orders/${recentProtocol.id}/protocol?lang=${lang}&print=1`, '_blank')}
                  className="px-6 py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold tracking-widest uppercase transition-colors shadow-[0_0_20px_rgba(16,185,129,0.3)] hover:shadow-[0_0_25px_rgba(16,185,129,0.5)] flex items-center gap-2 rounded-sm touch-manipulation"
                  title={lang === 'cs' ? 'Otevřít český protokol a tisk' : 'Open the English protocol and print'}
                >
                  <Printer className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              ))}

              <button
                onClick={() => {
                  localStorage.removeItem('recentProtocol');
                  setRecentProtocol(null);
                }}
                className="px-4 py-3.5 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-faint)] hover:text-[var(--text-main)] text-[10px] uppercase tracking-wider transition-colors rounded-sm"
                title="Zavřít oznámení a vrátit se na aktivitu"
              >
                Zavřít
              </button>
            </div>
            
            <div className="flex items-center gap-2 text-[10px] text-emerald-700/70 dark:text-emerald-400/70 font-mono mt-6">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
              <span>Automatický návrat na přehled za {recentProtocol.timeRemaining}s</span>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-2 short:col-span-3 border border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden rounded-none shadow-sm lg:flex lg:flex-col lg:min-h-0">

          <div className="p-5 short:p-3 border-b border-[var(--border-strong)] flex justify-between items-center bg-[var(--bg-main)]">
            <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)]">
              Nedávná aktivita
            </h2>
            <Link href="/orders" className="text-[10px] uppercase tracking-widest text-blue-400 hover:text-blue-300 transition-colors">
              Zobrazit Vše &rarr;
            </Link>
          </div>
          <div className="w-full overflow-x-auto no-scrollbar lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <tbody className="divide-y divide-[var(--border-color)]">
                {loading ? (
                  <tr><td className="p-6 text-[10px] text-center uppercase tracking-widest text-[var(--text-faint)]">Načítám...</td></tr>
                ) : (
                  recentOrders.map(order => (
                    <tr key={order.id} className="hover:bg-[var(--bg-hover)] transition-colors group">
                      <td className="px-4 sm:px-6 short:px-3 py-3 sm:py-4 short:py-2">
                        <Link href={`/orders/${order.id}`} className="block">
                          <span className="text-[11px] font-semibold tracking-widest uppercase text-[var(--text-main)] group-hover:text-blue-500 dark:group-hover:text-blue-400 transition-colors">
                            {order.znacka} {order.model}
                          </span>
                          <span className="block text-[9px] text-[var(--text-faint)] uppercase tracking-widest mt-1">Zákazník: {order.zakaznik?.jmeno}</span>
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 short:px-3 py-3 sm:py-4 short:py-2 text-center whitespace-nowrap w-28 sm:w-32 align-middle">
                        <div className="flex items-center justify-end sm:justify-center">
                          <select
                            value={order.stav?.replace('Prodáno', 'Prodano') || 'Přijato'}
                            onChange={(e) => handleStatusChange(order.id, e.target.value)}
                            style={{
                              textAlign: 'center',
                              textAlignLast: 'center',
                              backgroundImage: 'none',
                              paddingLeft: 0,
                              paddingRight: 0,
                            }}
                            className={`h-7 w-24 sm:w-28 text-center text-[9px] uppercase tracking-wider font-semibold font-mono border rounded-sm cursor-pointer focus:outline-none transition-colors touch-manipulation mx-auto block ${getStatusBadgeStyle(order.stav)}`}
                            title="Klikněte pro rychlou změnu stavu zakázky"
                          >
                            <option value="Přijato" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Přijato</option>
                            <option value="Diagnostika" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Diagnostika</option>
                            <option value="Opravuje se" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Opravuje se</option>
                            <option value="Čeká na díly" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Čeká na díly</option>
                            <option value="Seřizování" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Seřizování</option>
                            <option value="Hotovo" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Hotovo</option>
                            <option value="Na prodej" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Na prodej</option>
                            <option value="Prodano" className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100">Prodáno</option>
                          </select>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
                {!loading && recentOrders.length === 0 && (
                  <tr><td className="p-6 text-[10px] text-center uppercase tracking-widest text-[var(--text-faint)]">Zatím žádné zakázky.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        )}

      </div>

      {/* Upozornění vyžadující akci (stažení inzerátu, expirace tokenu…) */}
      {alerts.length > 0 && (
        <div className="space-y-2 lg:space-y-0 short:space-y-0 lg:grid short:grid lg:grid-cols-3 short:grid-cols-3 lg:gap-3 short:gap-2 lg:flex-shrink-0">
          {alerts.slice(0, 3).map(a => (
            <div key={a.id} className="p-3 border border-amber-500/40 bg-amber-500/10 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-amber-600 dark:text-amber-300">{a.title}</p>
                <p className="text-[var(--text-muted)] mt-0.5 lg:line-clamp-2 short:line-clamp-3" title={a.message}>{a.message}</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/market/alerts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id }) });
                  if (res.ok) setAlerts(prev => prev.filter(x => x.id !== a.id));
                }}
                className="flex-shrink-0 text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-faint)] hover:text-[var(--text-main)]"
              >
                Vyřízeno
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
