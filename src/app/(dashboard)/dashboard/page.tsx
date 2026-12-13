'use client';
import { useEffect, useState } from 'react';
import { StatusMenu } from '@/components/ui/StatusMenu';
import Link from 'next/link';
import { ArrowUpRight, Clock, AlertCircle, LayoutDashboard, Plus, Printer, CheckCircle, ExternalLink } from 'lucide-react';
import { InstagramIcon } from '@/components/ui/InstagramIcon';

type DashboardStats = {
  monthlyProfit?: number; revenue?: number; expenses?: number; activeOrders?: number;
};
type RecentOrder = { id: number; stav: string; typ_zakazky?: string | null; znacka?: string | null; model?: string | null; zakaznik?: { jmeno?: string | null } | null };

type IgPostItem = {
  id: number;
  type: 'Reel' | 'Karusel';
  watch: string;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  saved: number;
  shares: number;
  permalink?: string | null;
  avgWatchTime?: number | null;
  skipRate?: number | null;
  profileVisits?: number | null;
};

type ScheduledPostItem = {
  id: number;
  type: 'Reel' | 'Karusel';
  watch: string;
  phase: string;
};

type DayBar = { key: string; day: string; fullDay: string; val: number | null; reach: number | null; h: string };

type IgStats = {
  connected: boolean;
  username: string;
  dailyLimit: number;
  publishedToday: number;
  daysRemaining?: number | null;
  totalViews: number;
  totalReach: number;
  totalInteractions: number;
  totalLikes: number;
  totalComments: number;
  totalSaves: number;
  totalShares: number;
  engagementRate: number;
  reelCount: number;
  reelViews: number;
  carouselCount: number;
  carouselViews: number;
  publishedPosts: IgPostItem[];
  scheduledPosts: ScheduledPostItem[];
  week: DayBar[];
  followers: number | null;
  trendError: string | null;
};

export default function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentOrders, setRecentOrders] = useState<RecentOrder[]>([]);
  const [igStats, setIgStats] = useState<IgStats | null>(null);
  const [hoveredBar, setHoveredBar] = useState<DayBar | null>(null);
  const [loading, setLoading] = useState(true);
  const [recentProtocol, setRecentProtocol] = useState<{ id: number; title?: string; timeRemaining: number } | null>(null);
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


  useEffect(() => {
    let isMounted = true;
    Promise.all([
      // Výpadek jedné části nesmí shodit ostatní, ale ani se tvářit jako nula.
      fetch('/api/stats').then(res => res.ok ? res.json() : null).catch(() => null),
      fetch('/api/orders?limit=5').then(res => res.ok ? res.json() : null).catch(() => null),
      fetch('/api/social/status').then(res => res.ok ? res.json() : null).catch(() => null),
      fetch('/api/social/assets?pro=prehled').then(res => res.ok ? res.json() : null).catch(() => null),
      fetch('/api/social/account').then(res => res.ok ? res.json() : null).catch(() => null),
    ]).then(([statsData, ordersData, socialStatus, socialAssets, account]) => {
      if (!isMounted) return;
      if (statsData) setStats(statsData);
      if (!statsData || !Array.isArray(ordersData) || !socialAssets) setStatusError('Část přehledu se nepodařilo načíst. Zkuste stránku obnovit.');
      if (Array.isArray(ordersData)) {
        setRecentOrders(ordersData.slice(0, 5));
      }

      // Výpočet agregovaných statistik z Instagramu
      interface AssetRow {
        id: number;
        stav: string;
        typ: string;
        faze?: string | null;
        permalink?: string | null;
        publikovano_kdy?: string | null;
        metriky_json: string | null;
        zakazka_id: number;
        zakazka?: { znacka?: string | null; model?: string | null };
      }
      const assets: AssetRow[] = socialAssets?.assets || [];
      let views = 0;
      let reach = 0;
      let interactions = 0;
      let likes = 0;
      let comments = 0;
      let saves = 0;
      let shares = 0;
      let reelCount = 0;
      let reelViews = 0;
      let carouselCount = 0;
      let carouselViews = 0;
      const publishedPosts: IgPostItem[] = [];
      const scheduledPosts: ScheduledPostItem[] = [];

      for (const a of assets) {
        const watchName = [a.zakazka?.znacka, a.zakazka?.model].filter(Boolean).join(' ') || `Zakázka #${a.zakazka_id}`;
        if (a.stav === 'SCHEDULED') {
          scheduledPosts.push({
            id: a.id,
            type: a.typ === 'REEL' ? 'Reel' : 'Karusel',
            watch: watchName,
            phase: a.faze || 'SERVIS',
          });
        }
        if (a.stav === 'PUBLISHED') {
          type Snap = { at?: string; values?: Record<string, number> };
          let metricsObj: { snapshots?: Snap[]; now?: Snap | null } | null = null;
          try {
            metricsObj = a.metriky_json ? JSON.parse(a.metriky_json) : null;
          } catch {}
          const snaps = [...(metricsObj?.snapshots || []), ...(metricsObj?.now ? [metricsObj.now] : [])]
            .sort((x, y) => Date.parse(x.at ?? '') - Date.parse(y.at ?? ''));
          const latestSnap = snaps.length > 0 ? snaps[snaps.length - 1]?.values : null;
          const pViews = latestSnap?.views || 0;
          const pReach = latestSnap?.reach || 0;
          const pLikes = latestSnap?.likes || 0;
          const pComments = latestSnap?.comments || 0;
          const pSaved = latestSnap?.saved || 0;
          const pShares = latestSnap?.shares || 0;
          const pInteractions = latestSnap?.total_interactions || (pLikes + pComments + pShares + pSaved);

          views += pViews;
          reach += pReach;
          interactions += pInteractions;
          likes += pLikes;
          comments += pComments;
          saves += pSaved;
          shares += pShares;

          if (a.typ === 'REEL') {
            reelCount++;
            reelViews += pViews;
          } else {
            carouselCount++;
            carouselViews += pViews;
          }

          publishedPosts.push({
            id: a.id,
            type: a.typ === 'REEL' ? 'Reel' : 'Karusel',
            watch: watchName,
            views: pViews,
            reach: pReach,
            likes: pLikes,
            comments: pComments,
            saved: pSaved,
            shares: pShares,
            permalink: a.permalink,
            avgWatchTime: latestSnap?.ig_reels_avg_watch_time ? Math.round(latestSnap.ig_reels_avg_watch_time / 1000) : null,
            skipRate: latestSnap?.reels_skip_rate ?? null,
            profileVisits: latestSnap?.profile_visits ?? null,
          });
        }
      }

      // Graf: denní zhlédnutí celého účtu z Instagramu (i staré posty), ne součet nových postů podle dne vydání.
      type TrendDay = { date: string; views: number | null; reach: number | null };
      const trendDays: TrendDay[] = Array.isArray(account?.days) ? account.days : [];
      const max = Math.max(1, ...trendDays.map(d => d.views ?? 0));
      const week: DayBar[] = trendDays.map(d => {
        const date = new Date(`${d.date}T12:00:00`);
        const name = (f: 'short' | 'long') => { const t = date.toLocaleDateString('cs-CZ', { weekday: f }); return t.charAt(0).toUpperCase() + t.slice(1); };
        return {
          key: d.date, day: name('short'), fullDay: `${name('long')} ${date.getDate()}. ${date.getMonth() + 1}.`,
          val: d.views, reach: d.reach, h: d.views ? `${Math.max(6, Math.round((d.views / max) * 100))}%` : '2px',
        };
      });

      const engRate = reach > 0 ? Math.round((interactions / reach) * 1000) / 10 : 0;

      if (socialAssets) setIgStats({
        connected: !!socialStatus?.ready,
        username: socialStatus?.username || 'aurivon.watch',
        dailyLimit: socialStatus?.dailyLimit || 3,
        publishedToday: socialStatus?.publishedToday || 0,
        daysRemaining: socialStatus?.daysRemaining ?? null,
        totalViews: views,
        totalReach: reach,
        totalInteractions: interactions,
        totalLikes: likes,
        totalComments: comments,
        totalSaves: saves,
        totalShares: shares,
        engagementRate: engRate,
        reelCount,
        reelViews,
        carouselCount,
        carouselViews,
        publishedPosts,
        scheduledPosts,
        week,
        followers: typeof account?.followers === 'number' ? account.followers : null,
        trendError: account?.error && !trendDays.length ? String(account.error) : null,
      });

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
    <div className="p-3 sm:p-6 md:p-8 short:p-2.5 max-w-6xl mx-auto min-h-full h-full flex flex-col gap-3 sm:gap-6 lg:gap-6 short:gap-2 pb-2 sm:pb-3 lg:pb-[101px] short:pb-1.5 lg:h-full lg:space-y-0 short:h-full short:space-y-0">
      {/* Page Header - Unified Swiss Atelier Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4 lg:flex-shrink-0 short:flex-shrink-0">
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
        <div role="alert" className="p-3 border border-red-500/40 bg-red-500/10 text-red-500 dark:text-red-300 text-xs flex items-start justify-between gap-3 flex-shrink-0">
          <span>{statusError}</span>
          <button type="button" onClick={() => setStatusError('')} aria-label="Zavřít" className="flex-shrink-0 hover:opacity-70">✕</button>
        </div>
      )}

      {/* KPI KARTY */}
      <div className="grid grid-cols-2 lg:grid-cols-4 short:grid-cols-4 gap-2.5 sm:gap-4 short:gap-2 flex-shrink-0">
        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate">Zisk · 30 d</span>
            <ArrowUpRight className="w-3.5 h-3.5 flex-shrink-0 text-emerald-400" />
          </div>
          <div className={`text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium truncate mt-1 ${(stats?.monthlyProfit ?? 0) < 0 ? 'text-red-400' : 'text-[var(--text-main)]'}`}>
            {stats?.monthlyProfit == null ? '—' : `${stats.monthlyProfit.toLocaleString('cs-CZ')} Kč`}
          </div>
        </div>
        
        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate">Obrat · 30 d</span>
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-[var(--text-main)] truncate mt-1">
            {stats?.revenue == null ? '—' : `${stats.revenue.toLocaleString('cs-CZ')} Kč`}
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate">Náklady · 30 d</span>
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-red-400/90 truncate mt-1">
            {stats?.expenses == null ? '—' : `${stats.expenses.toLocaleString('cs-CZ')} Kč`}
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-color)] p-3 sm:p-5 short:p-2.5 flex flex-col justify-between h-20 sm:h-28 short:h-[3.75rem] transition-colors">
          <div className="flex justify-between items-center text-[var(--text-faint)] gap-1">
            <span className="text-[9px] sm:text-[10px] uppercase tracking-[0.15em] font-semibold truncate">Na ponku</span>
            <Clock className="w-3.5 h-3.5 flex-shrink-0 text-[var(--text-muted)]" />
          </div>
          <div className="text-sm sm:text-lg md:text-xl short:text-sm font-mono font-medium text-[var(--text-main)] truncate mt-1">
            {stats?.activeOrders ?? '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 short:grid-cols-5 gap-4 sm:gap-6 lg:gap-6 short:gap-3 flex-1 min-h-0">
        
        {/* LEVÝ SLOUPEC: Instagram statistiky + upozornění */}
        <div className="lg:col-span-1 short:col-span-2 flex flex-col gap-4 lg:gap-6 short:gap-3 flex-1 min-h-0">
          <div className="border border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden rounded-none shadow-sm flex flex-col flex-1 min-h-0">
            <div className="px-5 py-4 short:p-3 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between">
              <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)] flex items-center gap-2 min-w-0">
                <InstagramIcon className="w-4 h-4 text-pink-500 flex-shrink-0" />
                <span className="truncate">Instagram · @{igStats?.username || 'aurivon.watch'}</span>
              </h2>
              <Link href="/media" className="whitespace-nowrap flex-shrink-0 text-[9.5px] uppercase tracking-widest text-blue-400 hover:text-blue-300 transition-colors">
                Správa &rarr;
              </Link>
            </div>
            <div tabIndex={0} role="region" aria-label="Další informace" className="p-4 short:p-3 space-y-3.5 short:space-y-2.5 flex-1 lg:min-h-0 short:min-h-0 overflow-y-auto no-scrollbar flex flex-col">
              {loading ? (
                <div className="text-[10px] text-[var(--text-faint)] uppercase tracking-widest">Načítám...</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    <div className="p-2.5 sm:p-3 bg-[var(--bg-main)] border border-[var(--border-color)]">
                      <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Sledující</p>
                      <p className="text-sm sm:text-base font-mono font-medium text-[var(--text-main)] mt-1">
                        {igStats?.followers?.toLocaleString('cs-CZ') ?? '—'}
                      </p>
                    </div>
                    <div className="p-2.5 sm:p-3 bg-[var(--bg-main)] border border-[var(--border-color)]">
                      <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]" title="Součet zhlédnutí všech publikovaných příspěvků">Zhlédnutí postů</p>
                      <p className="text-sm sm:text-base font-mono font-medium text-[var(--text-main)] mt-1">
                        {igStats?.totalViews.toLocaleString('cs-CZ') ?? '—'}
                      </p>
                    </div>
                    <div className="p-2.5 sm:p-3 bg-[var(--bg-main)] border border-[var(--border-color)]">
                      <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Interakce</p>
                      <p className="text-sm sm:text-base font-mono font-medium text-[var(--text-main)] mt-1">
                        {igStats?.totalInteractions.toLocaleString('cs-CZ') ?? '—'}
                      </p>
                    </div>
                    <div className="p-2.5 sm:p-3 bg-[var(--bg-main)] border border-[var(--border-color)]">
                      <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Dnes odesláno</p>
                      <p className="text-sm sm:text-base font-mono font-medium text-[var(--text-main)] mt-1">
                        {igStats?.publishedToday ?? '—'} / {igStats?.dailyLimit || 3}
                      </p>
                    </div>
                  </div>

                  {/* MINIMALISTICKÝ SLOUPCOVÝ GRAF ZA 7 DNÍ S INTERAKTIVNÍM HOVEREM */}
                  <div className="p-2.5 sm:p-3 bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="flex items-center justify-between text-[8.5px] uppercase tracking-widest mb-2 h-4">
                      <span className="text-[var(--text-faint)]" title="Zhlédnutí celého účtu po dnech podle Instagramu (data se zpožďují až 2 dny)">Zhlédnutí účtu · 7 dní</span>
                      {hoveredBar ? (
                        <div className="flex items-center gap-1.5 font-mono text-[9px] text-blue-400 animate-in fade-in duration-150">
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_6px_rgba(34,211,238,0.8)]" />
                          <span className="font-semibold uppercase tracking-wider">{hoveredBar.fullDay}</span>
                          <span className="text-[var(--text-main)] font-bold text-[10px]">{hoveredBar.val?.toLocaleString('cs-CZ') ?? '—'}</span>
                          {hoveredBar.reach != null && <span className="text-[var(--text-muted)]">· dosah {hoveredBar.reach.toLocaleString('cs-CZ')}</span>}
                        </div>
                      ) : (
                        <span className="font-mono text-[var(--text-muted)] text-[8.5px]">
                          {igStats?.trendError ? 'nedostupné' : `${(igStats?.week ?? []).reduce((n, b) => n + (b.val ?? 0), 0).toLocaleString('cs-CZ')} celkem`}
                        </span>
                      )}
                    </div>
                    <div className="h-14 sm:h-16 flex items-end justify-between gap-1.5 sm:gap-2 pt-2 pb-1 border-b border-[var(--border-color)] relative">
                      {(igStats?.week ?? []).map((bar) => {
                        const isHovered = hoveredBar?.key === bar.key;
                        return (
                          <div 
                            key={bar.key} 
                            className="flex-1 flex flex-col items-center justify-end h-full relative cursor-pointer group"
                            onMouseEnter={() => setHoveredBar(bar)}
                            onMouseLeave={() => setHoveredBar(null)}
                          >
                            {/* Fancy Hover Tooltip s ambientní září a šipkou */}
                            <div className={`dark absolute -top-7 left-1/2 -translate-x-1/2 transition-all duration-200 pointer-events-none z-30 whitespace-nowrap px-2 py-0.5 rounded-[2px] bg-[#080d1a] border border-blue-500/60 shadow-[0_4px_16px_rgba(0,0,0,0.7),0_0_10px_rgba(59,130,246,0.35)] flex items-center gap-1 ${
                              isHovered ? 'opacity-100 -translate-y-0.5 scale-100' : 'opacity-0 translate-y-1 scale-95'
                            }`}>
                              <span className="text-[10px] font-mono font-bold tracking-tight text-white">
                                {bar.val?.toLocaleString('cs-CZ') ?? '—'}
                              </span>
                              <span className="text-[7.5px] font-mono uppercase tracking-widest text-cyan-400 font-semibold">
                                zhl.
                              </span>
                              <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-[3.5px] border-x-transparent border-t-[3.5px] border-t-blue-500/60" />
                            </div>

                            {/* Sloupec s gradientem a září při hoveru */}
                            <div 
                              style={{ height: bar.h }}
                              className={`w-full max-w-[16px] rounded-[1.5px] transition-all duration-200 ${
                                isHovered 
                                  ? 'bg-gradient-to-t from-blue-600 to-cyan-400 scale-y-105 shadow-[0_0_12px_rgba(59,130,246,0.6)]' 
                                  : 'bg-blue-500/25 dark:bg-blue-400/20 hover:bg-blue-500/60'
                              }`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between gap-1.5 sm:gap-2 text-center mt-1 text-[8px] font-mono text-[var(--text-faint)] uppercase">
                      {(igStats?.week ?? []).map(b => (
                        <span key={b.key} className={`flex-1 transition-colors ${hoveredBar?.key === b.key ? 'text-blue-400 font-semibold' : ''}`}>
                          {b.day}
                        </span>
                      ))}
                    </div>
                    {igStats?.trendError && <p className="mt-1.5 text-[9px] text-[var(--text-faint)] truncate" title={igStats.trendError}>Instagram teď statistiky nevrátil.</p>}
                  </div>

                  {igStats && igStats.publishedPosts.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-color)]">
                      <div className="flex items-center justify-between text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-2">
                        <span>Příspěvky</span>
                      </div>
                      <div className="space-y-1.5">
                        {igStats.publishedPosts.slice(0, 2).map(p => (
                          <div key={p.id} className="p-2.5 bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className={`text-[7.5px] font-mono px-1 py-0.2 border uppercase ${p.type === 'Reel' ? 'text-purple-600 dark:text-purple-400 border-purple-500/30 bg-purple-500/10' : 'text-cyan-600 dark:text-cyan-400 border-cyan-500/30 bg-cyan-500/10'}`}>
                                  {p.type}
                                </span>
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-main)] truncate">
                                  {p.watch}
                                </span>
                              </div>
                              <p className="text-[9px] font-mono text-[var(--text-muted)] mt-0.5 truncate">
                                {p.views.toLocaleString('cs-CZ')} zhl. · {p.likes} líbí se{p.comments ? ` · ${p.comments} kom.` : ''}
                              </p>
                            </div>
                            {p.permalink && (
                              <a
                                href={p.permalink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-shrink-0 text-[9px] text-blue-500 dark:text-blue-400 hover:opacity-80 font-mono flex items-center gap-1 px-1.5 py-1 border border-blue-500/20 bg-blue-500/5"
                              >
                                <span>IG</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="pt-2 border-t border-[var(--border-color)] flex items-center justify-between text-[9px]">
                    <span className="uppercase tracking-widest text-[var(--text-faint)]">Fronta</span>
                    <span className="font-mono text-[var(--text-muted)] truncate max-w-[70%] text-right">
                      {igStats?.scheduledPosts && igStats.scheduledPosts.length > 0 
                        ? igStats.scheduledPosts.map(s => s.watch).join(', ')
                        : '—'
                      }
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Upozornění vyžadující akci (stažení inzerátu, marže…) */}
          {alerts.length > 0 && (
            <div className="space-y-2 short:space-y-1.5 flex-shrink-0">
              {alerts.slice(0, 2).map(a => (
                <div key={a.id} className="p-3 short:p-2.5 border border-amber-500/40 bg-amber-500/10 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-amber-600 dark:text-amber-300">{a.title}</p>
                    <p className="text-[var(--text-muted)] mt-0.5 line-clamp-3" title={a.message}>{a.message}</p>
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

        {/* POSLEDNÍ ZAKÁZKY */}
        
        {recentProtocol ? (
          <div className="lg:col-span-2 short:col-span-3 border border-emerald-400/50 dark:border-emerald-600/40 bg-emerald-500/10 dark:bg-emerald-950/25 p-6 sm:p-8 flex flex-col items-center justify-center text-center relative overflow-hidden rounded-none shadow-sm animate-in fade-in zoom-in-95 duration-300 flex-1 lg:min-h-0 short:min-h-0 lg:overflow-y-auto short:overflow-y-auto no-scrollbar">
            <div className="w-14 h-14 sm:w-16 sm:h-16 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mb-4">
              <CheckCircle className="w-7 h-7 sm:w-8 sm:h-8" />
            </div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400 font-semibold mb-1">
              Servisní protokol vystaven
            </div>
            <h2 className="text-base sm:text-xl font-light tracking-[0.15em] uppercase text-[var(--text-main)] mb-6">
              {recentProtocol.title || `Zakázka #${recentProtocol.id}`}
            </h2>
            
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
              >
                Zavřít
              </button>
            </div>
            
            <div className="flex items-center gap-2 text-[10px] text-emerald-700/70 dark:text-emerald-400/70 font-mono mt-6">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
              <span>{recentProtocol.timeRemaining}s</span>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-2 short:col-span-3 border border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden rounded-none shadow-sm flex flex-col flex-1 min-h-0">

          <div className="p-5 short:p-3 border-b border-[var(--border-strong)] flex justify-between items-center bg-[var(--bg-main)]">
            <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)]">
              Nedávná aktivita
            </h2>
            <Link href="/orders" className="text-[10px] uppercase tracking-widest text-blue-400 hover:text-blue-300 transition-colors">
              Zobrazit Vše &rarr;
            </Link>
          </div>
          <div className="w-full overflow-x-auto no-scrollbar flex-1 lg:min-h-0 short:min-h-0 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <tbody className="divide-y divide-[var(--border-color)]">
                {loading ? (
                  <tr><td className="p-6 text-[10px] text-center uppercase tracking-widest text-[var(--text-faint)]">Načítám...</td></tr>
                ) : (
                  recentOrders.map(order => (
                    <tr key={order.id} className="hover:bg-[var(--bg-hover)] transition-colors group">
                      <td className="px-4 sm:px-6 short:px-3 py-3 lg:py-2.5 short:py-2">
                        <Link href={`/orders/${order.id}`} className="block">
                          <span className="text-[11px] font-semibold tracking-widest uppercase text-[var(--text-main)] group-hover:text-blue-500 dark:group-hover:text-blue-400 transition-colors">
                            {order.znacka} {order.model}
                          </span>
                          {order.zakaznik?.jmeno && (
                            <span className="block text-[9px] text-[var(--text-faint)] uppercase tracking-widest mt-0.5">{order.zakaznik.jmeno}</span>
                          )}
                        </Link>
                      </td>
                      <td className="px-4 sm:px-6 short:px-3 py-3 lg:py-2.5 short:py-2 text-center whitespace-nowrap w-28 sm:w-32 align-middle">
                        <div className="flex items-center justify-end sm:justify-center">
                          <StatusMenu value={order.stav} orderType={order.typ_zakazky} onChange={next => handleStatusChange(order.id, next)} className="mx-auto" />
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

    </div>
  );
}
