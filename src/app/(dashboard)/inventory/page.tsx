'use client';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '@/components/ui/useDialog';
import { Plus, Trash2, ArrowRight, AlertCircle, Boxes, Search, X } from 'lucide-react';

type Part = { id: number; nazev: string; kategorie?: string | null; skladem: number; min_limit?: number | null; nakupni_cena?: number | null };
type OrderOption = { id: number; stav: string; znacka?: string | null; model?: string | null; zakaznik?: { jmeno?: string | null } | null };
// Do uzavřené zakázky se díly nevydávají.
const CLOSED = new Set(['Hotovo', 'Prodano', 'Prodáno', 'Předáno', 'Predano', 'Odevzdáno', 'Odevzdano']);
/** Chyba ze serveru řekne proč; bez ní obecný text. */
const failed = async (res: Response, text: string) => new Error((await res.json().catch(() => ({}))).error || text);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function InventoryPage() {
  const [parts, setParts] = useState<Part[]>([]);
  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  // New part
  const [showAddForm, setShowAddForm] = useState(false);
  const [newNazev, setNewNazev] = useState('');
  const [newKategorie, setNewKategorie] = useState('');
  const [newSkladem, setNewSkladem] = useState('');
  const [newMinLimit, setNewMinLimit] = useState('');
  const [newNakupni, setNewNakupni] = useState('');
  const [newProdejni, setNewProdejni] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  // Modal state
  const [assignModal, setAssignModal] = useState<{ isOpen: boolean, part: Part | null }>({ isOpen: false, part: null });
  const [assignOrderId, setAssignOrderId] = useState('');
  const [assignQty, setAssignQty] = useState('1');
  const [assignError, setAssignError] = useState('');
  const [isAssigning, setIsAssigning] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [p, o] = await Promise.all([fetch('/api/parts'), fetch('/api/orders')]);
      if (!p.ok || !o.ok) throw new Error('Sklad se nepodařilo načíst.');
      const list: OrderOption[] = await o.json();
      setParts(await p.json());
      setOrders(list.filter(x => !CLOSED.has(x.stav)));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { const t = setTimeout(fetchData, 0); return () => clearTimeout(t); }, [fetchData]);

  const handleAddPart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNazev || isSubmitting) return;
    setIsSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/parts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nazev: newNazev, kategorie: newKategorie, skladem: newSkladem, min_limit: newMinLimit, nakupni_cena: newNakupni, prodejni_cena: newProdejni })
      });
      if (!res.ok) throw await failed(res, 'Nepodařilo se přidat díl');
      setNewNazev(''); setNewKategorie(''); setNewSkladem(''); setNewMinLimit(''); setNewNakupni(''); setNewProdejni('');
      setShowAddForm(false);
      fetchData();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (deletingId) return;
    if (!confirm('Smazat položku ze skladu?')) return;
    setDeletingId(id);
    setError('');
    try {
      const res = await fetch(`/api/parts/${id}`, { method: 'DELETE' });
      if (!res.ok) throw await failed(res, 'Nepodařilo se smazat díl');
      fetchData();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setDeletingId(null);
    }
  };

  const handleAssign = async () => {
    if (!assignOrderId || !assignModal.part || isAssigning) return;
    setIsAssigning(true);
    setAssignError('');
    try {
      const res = await fetch('/api/inventory/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: assignOrderId, partId: assignModal.part.id, quantity: assignQty })
      });
      if (!res.ok) throw await failed(res, 'Nepodařilo se vydat díl');
      setAssignModal({ isOpen: false, part: null });
      fetchData();
    } catch (err) {
      setAssignError(errMsg(err));
    } finally {
      setIsAssigning(false);
    }
  };

  const closeAssign = () => { if (!isAssigning) setAssignModal({ isOpen: false, part: null }); };
  const dialogRef = useDialog(assignModal.isOpen, closeAssign);

  const filteredParts = parts.filter(p => 
    p.nazev?.toLowerCase().includes(search.toLowerCase()) ||
    p.kategorie?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-32">
      {/* Header & Controls - Matching Zakázky layout with full-width search on mobile/landscape */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center justify-between gap-3 w-full lg:w-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <Boxes className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
            <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
              Inventář
            </h1>
            <span className="hidden sm:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono">
              {search ? `• ${filteredParts.length} z ${parts.length}` : `• ${parts.length} položek`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input 
              type="search"
              aria-label="Hledat díl"
              placeholder="Hledat díl, kategorii..." 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-8 h-8 bg-[var(--bg-card)] border border-[var(--border-color)] text-xs rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder-slate-400 transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors p-0.5"
                title="Vymazat hledání"
                aria-label="Vymazat hledání"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-colors flex-shrink-0 whitespace-nowrap touch-manipulation"
          >
            <Plus className={`w-3.5 h-3.5 transition-transform ${showAddForm ? 'rotate-45' : ''}`} />
            <span>{showAddForm ? 'Zavřít' : 'Nový Díl'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-500/10 border border-red-500/40 text-red-600 dark:text-red-300 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" /> <span>{error}</span>
        </div>
      )}

      {/* Add Part Collapsible Drawer */}
      {showAddForm && (
        <form onSubmit={handleAddPart} className="p-3.5 sm:p-5 border border-[var(--border-strong)] bg-[var(--bg-card)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 short:grid-cols-4 gap-3 items-end animate-in fade-in duration-200">
          <div className="sm:col-span-2">
            <label htmlFor="partName" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Název dílu</label>
            <input id="partName" type="text" value={newNazev} onChange={e => setNewNazev(e.target.value)} required className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="Korunka Omega Speedmaster..." />
          </div>
          <div>
            <label htmlFor="partCat" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Kategorie</label>
            <input id="partCat" type="text" value={newKategorie} onChange={e => setNewKategorie(e.target.value)} className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="Korunky, sklíčka..." />
          </div>
          <div>
            <label htmlFor="partQty" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Skladem</label>
            <input id="partQty" min="0" step="1" inputMode="numeric" type="number" value={newSkladem} onChange={e => setNewSkladem(e.target.value)} className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="0" />
          </div>
          <div>
            <label htmlFor="partBuy" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Nákupní cena</label>
            <input id="partBuy" min="0" step="any" inputMode="decimal" type="number" value={newNakupni} onChange={e => setNewNakupni(e.target.value)} className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="0" />
          </div>
          <div>
            <label htmlFor="partSell" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Prodejní cena</label>
            <input id="partSell" type="number" min="0" step="any" inputMode="decimal" value={newProdejni} onChange={e => setNewProdejni(e.target.value)} className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="0" />
          </div>
          <div>
            <label htmlFor="partMin" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1 font-bold">Hlídat minimum</label>
            <input id="partMin" type="number" min="0" step="1" inputMode="numeric" value={newMinLimit} onChange={e => setNewMinLimit(e.target.value)} className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm" placeholder="0" />
          </div>
          <button type="submit" disabled={isSubmitting} className="w-full h-8 bg-blue-600 hover:bg-blue-500 text-white text-[10.5px] font-medium tracking-[0.15em] uppercase transition-colors rounded-sm shadow-sm flex items-center justify-center gap-1.5 disabled:opacity-50 touch-manipulation">
            <Plus className="w-3.5 h-3.5" /> <span>{isSubmitting ? 'Ukládám...' : 'Přidat díl'}</span>
          </button>
        </form>
      )}

      {/* Luxury Horology Atelier Table */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] overflow-hidden rounded-none shadow-sm">
        <div className="w-full overflow-x-auto no-scrollbar">
          <table className="w-full text-left border-collapse">
            <thead className="border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
              <tr className="text-[9px] uppercase tracking-[0.15em] sm:tracking-[0.2em] text-[var(--text-faint)]">
                <th className="px-3.5 sm:px-4 py-2.5 sm:py-3 font-semibold">Díl & Specifikace</th>
                <th className="px-2.5 sm:px-3 py-2.5 sm:py-3 font-semibold text-center whitespace-nowrap w-24">Skladem</th>
                <th className="px-2.5 sm:px-3 py-2.5 sm:py-3 font-semibold text-right whitespace-nowrap w-28">Nákup</th>
                <th className="px-3.5 sm:px-4 py-2.5 sm:py-3 font-semibold text-right whitespace-nowrap w-32">Akce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {loading ? (
                <tr><td colSpan={4} className="p-6 sm:p-8 text-center text-[10px] uppercase tracking-widest text-[var(--text-faint)]">Načítám inventář...</td></tr>
              ) : filteredParts.map((part) => (
                <tr key={part.id} className="hover:bg-[var(--bg-hover)] transition-colors group">
                  <td className="px-3.5 sm:px-4 py-2 sm:py-2.5">
                    <div className="font-medium text-[11.5px] sm:text-xs text-[var(--text-main)] tracking-wide leading-snug">
                      {part.nazev}
                    </div>
                    {part.kategorie && (
                      <span className="text-[8.5px] text-[var(--text-faint)] uppercase font-mono tracking-wider block mt-0.5">
                        {part.kategorie}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5 text-center whitespace-nowrap align-middle">
                    <span className={`h-7 inline-flex items-center justify-center w-16 sm:w-20 rounded-sm font-mono text-[10px] font-semibold tracking-wider text-center leading-none ${
                      part.skladem <= (part.min_limit || 0) 
                        ? 'bg-red-500/15 text-red-400 border border-red-500/30' 
                        : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                    }`}>
                      {part.skladem} ks
                    </span>
                  </td>
                  <td className="px-2.5 sm:px-3 py-2 sm:py-2.5 text-right whitespace-nowrap font-mono text-[11px] text-[var(--text-muted)] align-middle">
                    {part.nakupni_cena != null ? `${Number(part.nakupni_cena).toLocaleString('cs-CZ')} Kč` : '-'}
                  </td>
                  <td className="px-3.5 sm:px-4 py-2 sm:py-2.5 text-right whitespace-nowrap align-middle">
                    <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                      <button 
                        type="button"
                        onClick={() => { setAssignError(''); setAssignOrderId(''); setAssignQty('1'); setAssignModal({ isOpen: true, part }); }} 
                        className="h-7 px-2.5 bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 border border-blue-500/30 hover:border-blue-500/50 text-[9.5px] sm:text-[10px] font-semibold uppercase tracking-wider rounded-sm transition-colors inline-flex items-center justify-center gap-1 leading-none touch-manipulation"
                        title="Vydat díl do zakázky"
                      >
                        <span>Vydat</span>
                        <ArrowRight className="w-2.5 h-2.5" />
                      </button>
                      <button 
                        type="button"
                        onClick={() => handleDelete(part.id)} 
                        disabled={deletingId === part.id}
                        className="h-7 w-7 flex items-center justify-center text-[var(--text-muted)] hover:text-red-400 disabled:opacity-30 transition-colors rounded-sm hover:bg-red-500/10 touch-manipulation"
                        title="Smazat díl"
                        aria-label={`Smazat díl ${part.nazev}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filteredParts.length === 0 && !error && (
                <tr>
                  <td colSpan={4} className="p-6 sm:p-8 text-center text-[10px] uppercase tracking-widest text-[var(--text-faint)]">
                    {search ? `Žádné položky neodpovídají hledání "${search}".` : 'Žádné položky v inventáři.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {assignModal.isOpen && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center z-[99999] p-3 sm:p-4 select-none touch-pan-y"
          style={{
            paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
            paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0.75rem))',
            paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0.75rem))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))',
          }}
        >
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="assignTitle" tabIndex={-1} className="outline-none bg-[var(--bg-card)] border border-[var(--border-strong)] p-4 sm:p-6 w-full max-w-[420px] max-h-[90vh] overflow-y-auto no-scrollbar space-y-4 sm:space-y-5 animate-in fade-in zoom-in-95">
            <div className="border-b border-[var(--border-color)] pb-3">
              <h2 id="assignTitle" className="text-[13px] sm:text-[14px] font-medium tracking-[0.2em] uppercase text-[var(--text-main)] mb-1">Vydat do zakázky</h2>
              <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] truncate font-mono">Položka: <strong className="text-[var(--text-main)]">{assignModal.part?.nazev}</strong></p>
            </div>
            
            <div className="space-y-3">
              <div>
                <label htmlFor="assignOrder" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1.5 font-bold">Zakázka</label>
                <select id="assignOrder" value={assignOrderId} onChange={e => setAssignOrderId(e.target.value)} className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none">
                  <option value="">Vyberte zakázku...</option>
                  {orders.map(o => (
                    <option key={o.id} value={o.id}>#{o.id} - {o.znacka} {o.model} ({o.zakaznik?.jmeno})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="assignQty" className="block text-[9px] uppercase tracking-[0.15em] text-[var(--text-faint)] mb-1.5 font-bold">Počet kusů</label>
                <input id="assignQty" min="1" step="1" inputMode="numeric" type="number" value={assignQty} onChange={e => setAssignQty(e.target.value)} className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none" />
              </div>
            </div>

            {assignError && <p role="alert" className="text-xs text-red-600 dark:text-red-300">{assignError}</p>}
            <div className="flex gap-2.5 pt-3 border-t border-[var(--border-color)]">
              <button type="button" onClick={closeAssign} disabled={isAssigning} className="flex-1 py-2 border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)] text-[10px] uppercase tracking-widest font-semibold transition-colors disabled:opacity-50 touch-manipulation">
                Zrušit
              </button>
              <button type="button" onClick={handleAssign} disabled={isAssigning} className="flex-1 py-2 bg-blue-600 text-white text-[10px] uppercase tracking-widest font-semibold hover:bg-blue-500 transition-colors disabled:opacity-50 touch-manipulation">
                {isAssigning ? 'Vydávám...' : 'Potvrdit výdej'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
