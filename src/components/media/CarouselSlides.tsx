'use client';

import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

interface Options { cover: boolean; title: string; subtitle: string; end: boolean }
interface CJ { photoIds?: number[]; options?: Options; slides?: string[]; slides_for?: string }

const parse = (json: string | null | undefined): CJ => {
  try { const v = json ? JSON.parse(json) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

/**
 * Náhled slidů carouselu přesně tak, jak půjdou na Instagram (4:5), a jejich nastavení:
 * text na první fotce, závěrečný slide. Bez slidů pro aktuální výběr fotek je vyrobí sám.
 */
export function CarouselSlides({ asset, editable, onUpdated }: {
  asset: { id: number; kandidati_json?: string | null };
  editable: boolean;
  onUpdated: (asset: unknown) => void;
}) {
  const cj = parse(asset.kandidati_json);
  const valid = !!cj.slides?.length && !!cj.photoIds?.length && cj.slides_for === cj.photoIds.join(',');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Options | null>(null);
  const [big, setBig] = useState<string | null>(null);
  const tried = useRef<string | null>(null);
  const opts = draft ?? cj.options ?? null;
  const changed = !!draft && JSON.stringify(draft) !== JSON.stringify(cj.options);

  const render = async (options?: Options) => {
    setBusy(true); setErr(null);
    try {
      const res = await fetch('/api/media/carousel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: asset.id, ...(options ? { options } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.asset) throw new Error(data.error || 'Slidy se nepodařilo vyrobit');
      setDraft(null);
      onUpdated(data.asset);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Slidy se nepodařilo vyrobit');
    } finally { setBusy(false); }
  };

  // Slidy chybí (nový post / změněný výběr fotek) → vyrobit, jednou pro každý výběr.
  const key = `${asset.id}:${cj.photoIds?.join(',') ?? 'vse'}`;
  useEffect(() => {
    if (valid || busy || tried.current === key) return;
    tried.current = key;
    void render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, valid]);

  const set = (patch: Partial<Options>) => opts && setDraft({ ...opts, ...patch });
  const input = 'w-full h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-purple-500 rounded-sm disabled:opacity-50';

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Takhle půjde na Instagram</span>
        <span className="text-[10px] text-[var(--text-faint)]">
          {busy ? 'Připravuji slidy…' : valid ? `${cj.slides!.length} slidů · 4:5` : ''}
        </span>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 snap-x">
        {valid && !busy ? cj.slides!.map((u, i) => (
          <button key={u} type="button" onClick={() => setBig(u)} title="Zvětšit"
            className="relative flex-shrink-0 w-[132px] aspect-[4/5] border border-[var(--border-strong)] overflow-hidden snap-start bg-black">
            { }
            <img src={u} alt={`Slide ${i + 1}`} className="w-full h-full object-cover" loading="lazy" />
            <span className="absolute top-1 left-1 px-1 bg-black/70 text-[9px] font-mono text-white">{i + 1}</span>
          </button>
        )) : (
          <div className="w-full h-[165px] border border-dashed border-[var(--border-color)] flex items-center justify-center gap-2 text-[10.5px] text-[var(--text-faint)]">
            {busy ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Ořez na hodinky, sjednocení barev…</> : 'Slidy zatím nejsou'}
          </div>
        )}
      </div>

      {opts && editable && (
        <div className="space-y-2 p-2.5 border border-[var(--border-color)]">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
            <input type="checkbox" checked={opts.cover} disabled={busy} onChange={e => set({ cover: e.target.checked })} className="accent-purple-500" />
            Text na první fotce
          </label>
          {opts.cover && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5">
              <input value={opts.title} maxLength={40} disabled={busy} onChange={e => set({ title: e.target.value })}
                placeholder="Název hodinek" aria-label="Název na první fotce" className={input} />
              <input value={opts.subtitle} maxLength={60} disabled={busy} onChange={e => set({ subtitle: e.target.value })}
                placeholder="Např. Po servisu · přesnost +13 s/den" aria-label="Druhý řádek na první fotce" className={input} />
            </div>
          )}
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
            <input type="checkbox" checked={opts.end} disabled={busy} onChange={e => set({ end: e.target.checked })} className="accent-purple-500" />
            Závěrečný slide Aurivon („odkaz v biu“)
          </label>
          {changed && (
            <div className="flex items-center gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => render(draft!)}
                className="h-8 px-3 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-[10px] font-semibold uppercase tracking-wider rounded-sm">
                Použít
              </button>
              <button type="button" disabled={busy} onClick={() => setDraft(null)}
                className="h-8 px-3 border border-[var(--border-color)] text-[var(--text-muted)] text-[10px] uppercase tracking-wider rounded-sm">
                Zrušit
              </button>
            </div>
          )}
        </div>
      )}

      {err && <p role="alert" className="text-[10.5px] text-amber-600 dark:text-amber-300">{err}{' '}
        <button type="button" onClick={() => render()} className="underline">Zkusit znovu</button></p>}

      {big && (
        <div className="fixed inset-0 z-[99999] bg-black/90 flex items-center justify-center p-4" onClick={() => setBig(null)}>
          { }
          <img src={big} alt="Slide" className="max-h-full max-w-full object-contain" />
          <button type="button" aria-label="Zavřít" className="absolute top-3 right-3 h-9 w-9 flex items-center justify-center bg-black/70 text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
