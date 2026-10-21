'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Search, Plus, AlertCircle, Watch, Trash2, User } from 'lucide-react';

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

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const fetchOrders = () => {
    fetch('/api/orders')
      .then(res => {
        if (!res.ok) throw new Error('Nepodařilo se načíst data');
        return res.json();
      })
      .then(data => {
        setOrders(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(err => {
        setError(err.message || 'Došlo k chybě při načítání zakázek.');
        setLoading(false);
      });
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  const handleDeleteOrder = async (orderId: number, orderName: string) => {
    if (deletingId) return;
    const confirmed = window.confirm(`Opravdu chcete trvale smazat zakázku #${orderId} (${orderName})? Tato akce je nevratná.`);
    if (!confirmed) return;

    setDeletingId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Nepodařilo se smazat zakázku');
      }
      setOrders(prev => prev.filter(o => o.id !== orderId));
    } catch (err: any) {
      alert(err.message || 'Chyba při mazání zakázky');
    } finally {
      setDeletingId(null);
    }
  };

  const handleStatusChange = async (orderId: number, newStav: string) => {
    if (newStav === 'Hotovo') {
      const targetOrder = orders.find(o => o.id === orderId);
      const missing: string[] = [];
      if (!targetOrder?.serial_number?.trim()) missing.push('Výrobní číslo (Serial No.)');
      if (!targetOrder?.kalibr?.trim()) missing.push('Kalibr strojku');
      if (!targetOrder?.material_pouzdra?.trim()) missing.push('Materiál pouzdra');
      if (!targetOrder?.diagnostika || targetOrder.diagnostika.trim().length < 5) missing.push('Diagnostika a servisní práce');
      
      let hasTg = false;
      const tgStr = targetOrder?.timegrapher_out || targetOrder?.timegrapher_in;
      if (tgStr) {
        try {
          const parsed = typeof tgStr === 'string' ? JSON.parse(tgStr) : tgStr;
          hasTg = Object.values(parsed).some((pos: any) => 
            (pos?.d && String(pos.d).trim() !== '') || 
            (pos?.a && String(pos.a).trim() !== '') || 
            (pos?.b && String(pos.b).trim() !== '')
          );
        } catch {}
      }
      if (!hasTg) missing.push('Měření na vibrografu');

      if (missing.length > 0) {
        alert(`Zakázku #${orderId} nelze označit jako hotovou. Pro oficiální servisní protokol chybí:\n• ${missing.join('\n• ')}\n\nOtevírám detail zakázky k doplnění.`);
        router.push(`/orders/${orderId}`);
        return;
      }
    }

    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, stav: newStav } : o));
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stav: newStav })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Nepodařilo se změnit stav zakázky.');
      }
      if (newStav === 'Hotovo') {
        const targetOrder = orders.find(o => o.id === orderId);
        const title = `${targetOrder?.znacka || ''} ${targetOrder?.model || ''}`.trim() || `#${orderId}`;
        localStorage.setItem('recentProtocol', JSON.stringify({
          id: orderId,
          time: Date.now(),
          title
        }));
        router.push('/dashboard');
      }
    } catch (err: any) {
      alert(err.message || 'Chyba při změně stavu');
      fetchOrders();
    }
  };

  const filteredOrders = orders.filter(o => 
    o.znacka?.toLowerCase().includes(search.toLowerCase()) ||
    o.model?.toLowerCase().includes(search.toLowerCase()) ||
    o.zakaznik?.jmeno?.toLowerCase().includes(search.toLowerCase()) ||
    o.stav?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="p-4 sm:p-6 md:p-8 max-h-[500px]:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 max-h-[500px]:space-y-3">
      {/* Header & Controls - Responsive multi-tier layout to prevent cut-off on mobile */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center justify-between gap-3 w-full lg:w-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <Watch className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
            <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
              Zakázky
            </h1>
            <span className="hidden sm:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono">
              • {orders.length} zakázek
            </span>
          </div>
          <Link 
            href="/orders/new"
            className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-colors flex-shrink-0 whitespace-nowrap lg:hidden touch-manipulation"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nová Zakázka</span>
          </Link>
        </div>
        
        <div className="flex items-center gap-3 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input 
              type="text"
              placeholder="Hledat zakázku..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 h-8 bg-[var(--bg-card)] border border-[var(--border-strong)] focus:outline-none focus:border-blue-500 text-xs text-[var(--text-main)] placeholder-slate-400 rounded-sm transition-colors"
            />
          </div>
          <Link 
            href="/orders/new"
            className="hidden lg:flex h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase items-center gap-1.5 rounded-sm shadow-sm transition-colors flex-shrink-0 whitespace-nowrap touch-manipulation"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nová Zakázka</span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-950/30 border border-red-900/50 text-red-400 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4" /> {error}
        </div>
      )}

      {/* Luxury Horology Atelier Table with Compact Fluid Width (Zero Horizontal Scroll) */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] overflow-hidden rounded-none shadow-sm">
        <div className="w-full overflow-x-hidden">
          <table className="w-full text-left border-collapse table-auto">
            <thead className="border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
              <tr className="text-[9px] uppercase tracking-[0.15em] sm:tracking-[0.2em] text-[var(--text-faint)]">
                <th className="px-3 sm:px-4 py-2.5 sm:py-3 font-semibold">Zakázka &amp; Klient</th>
                <th className="px-2 sm:px-3 py-2.5 sm:py-3 font-semibold text-center whitespace-nowrap w-24 sm:w-28">Stav</th>
                <th className="px-3 sm:px-4 py-2.5 sm:py-3 font-semibold text-right whitespace-nowrap w-24 sm:w-28">Akce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {loading ? (
                <tr>
                  <td colSpan={3} className="px-6 py-8 text-center text-[var(--text-faint)] uppercase tracking-widest text-xs">
                    Načítám zakázky...
                  </td>
                </tr>
              ) : filteredOrders.map((order) => (
                <tr key={order.id} className="hover:bg-[var(--bg-hover)] transition-colors group">
                  <td className="px-3 sm:px-4 py-2 sm:py-2.5 min-w-0">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <span className="font-mono text-[9px] sm:text-[10px] text-blue-600 dark:text-blue-400 font-semibold px-1.5 py-0.5 bg-blue-500/10 border border-blue-500/25 rounded-sm flex-shrink-0">
                        #{order.id}
                      </span>
                      <span className="font-medium text-[11.5px] sm:text-[13px] text-[var(--text-main)] tracking-wide truncate">
                        {order.znacka} {order.model}
                      </span>
                    </div>
                    <div className="text-[9px] sm:text-[10px] text-[var(--text-muted)] tracking-wider mt-0.5 truncate flex items-center gap-1 font-mono">
                      <User className="w-2.5 h-2.5 text-[var(--text-faint)] flex-shrink-0" />
                      <span className="truncate">{order.zakaznik?.jmeno || 'Neznámý zákazník'}</span>
                      {order.zakaznik?.telefon && (
                        <span className="text-[var(--text-faint)] hidden xs:inline">• {order.zakaznik.telefon}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 sm:px-3 py-2 sm:py-2.5 text-center whitespace-nowrap w-24 sm:w-28 align-middle">
                    <div className="flex items-center justify-center w-full">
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
                        className={`h-7 w-24 sm:w-28 text-center text-[9px] sm:text-[10px] font-semibold tracking-wider uppercase border rounded-sm font-mono leading-none cursor-pointer focus:outline-none transition-colors touch-manipulation mx-auto block ${getStatusBadgeStyle(order.stav)}`}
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
                  <td className="px-3 sm:px-4 py-2 sm:py-2.5 text-right whitespace-nowrap w-24 sm:w-28 align-middle">
                    <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                      <Link 
                        href={`/orders/${order.id}`} 
                        className="h-7 px-2 sm:px-2.5 bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 border border-blue-500/30 hover:border-blue-500/50 text-[9.5px] sm:text-[10px] font-semibold uppercase tracking-wider rounded-sm transition-colors inline-flex items-center justify-center gap-1 leading-none touch-manipulation flex-shrink-0"
                      >
                        <span>Detail</span>
                        <span className="text-[11px]">&rarr;</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDeleteOrder(order.id, `${order.znacka} ${order.model || ''}`)}
                        disabled={deletingId === order.id}
                        className="h-7 w-7 flex items-center justify-center text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 transition-colors rounded-sm hover:bg-red-50 dark:hover:bg-red-950/30 touch-manipulation flex-shrink-0"
                        title="Smazat zakázku"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filteredOrders.length === 0 && !error && (
                <tr>
                  <td colSpan={3} className="px-6 py-8 text-center text-[var(--text-faint)] uppercase tracking-widest text-xs">
                    {search ? `Žádné zakázky neodpovídají hledání "${search}".` : 'Žádné zakázky k zobrazení'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
