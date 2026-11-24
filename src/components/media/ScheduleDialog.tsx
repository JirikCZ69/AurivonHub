import { createPortal } from 'react-dom';
import { AlertCircle, Calendar, Check, ShieldCheck, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { useDialog } from '@/components/ui/useDialog';
import { ScheduleSlots } from './ScheduleSlots';

/** Okno „Čas publikace": volný slot z fronty, přesný čas, nebo publikovat hned. */
export function ScheduleDialog({ asset, when, onWhen, igStatus, scheduling, publishing, onSchedule, onPublishNow, onClose }: {
  asset: { id: number; typ: string; video_cesta?: string | null; zakazka?: { znacka: string; model?: string | null } | null };
  when: string; onWhen: (v: string) => void;
  igStatus: { ready: boolean; problems: string[] } | null;
  scheduling: boolean; publishing: boolean;
  onSchedule: () => void; onPublishNow: () => void; onClose: () => void;
}) {
  const dialogRef = useDialog(true, onClose);
  return createPortal(
    <div 
      ref={dialogRef} role="dialog" aria-modal="true" aria-label="Čas publikace na Instagram" tabIndex={-1} className="outline-none fixed inset-0 bg-black/80 backdrop-blur-md z-[99999] flex items-center justify-center p-3 select-none"
      style={{
        overscrollBehavior: 'contain',
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0.75rem))',
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0.75rem))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Card 
        className="w-full max-w-[560px] p-3 sm:p-4 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl relative flex flex-col justify-between gap-2.5 rounded-none animate-in fade-in zoom-in-95 max-h-[94dvh] overflow-y-auto overscroll-contain"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--text-main)] truncate leading-tight">
                Čas publikace na Instagram
              </h3>
              <p className="text-[9.5px] text-[var(--text-faint)] truncate font-mono">
                {asset.typ === 'REEL' ? 'Reel 9:16' : 'Post'} • {asset.zakazka?.znacka} {asset.zakazka?.model || ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label="Zavřít"
            className="h-6 w-6 rounded-none flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)] transition-colors flex-shrink-0 touch-manipulation"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2-Column Ultra-Compact Body for Landscape & Desktop */}
        <div className="grid grid-cols-2 gap-3 items-start flex-shrink-0">
          {/* Col 1: Fronta — nejbližší volné sloty (max. 1 příspěvek denně) */}
          <ScheduleSlots assetId={asset.id} value={when} onPick={onWhen} />

          {/* Col 2: Přesné datum & čas + Meta Info */}
          <div className="space-y-1.5">
            <div>
              <label htmlFor="scheduleAt" className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                Přesné datum a čas:
              </label>
              <input
                id="scheduleAt"
                type="datetime-local"
                value={when}
                onChange={e => onWhen(e.target.value)}
                className="w-full px-2 py-1 h-8 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-mono"
              />
            </div>

            {igStatus?.ready ? (
              <div className="p-1.5 bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0 text-emerald-500 mt-0.5" />
                <p className="text-[9px] text-[var(--text-muted)] leading-tight">Plánovač v Hubu odešle příspěvek přes Meta Graph API v nastavený čas (Hub musí běžet).</p>
              </div>
            ) : (
              <div className="p-1.5 bg-amber-500/10 border border-amber-500/30 flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-amber-500 mt-0.5" />
                <p className="text-[9px] text-[var(--text-muted)] leading-tight">Instagram není napojen ({igStatus?.problems[0] ?? 'zjišťuji…'}). Příspěvek se uloží jako naplánovaný, ale odešle se až po napojení v Nastavení.</p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)] flex-shrink-0">
          <button
            type="button"
            onClick={() => onClose()}
            className="h-7 px-3 text-[10px] font-semibold tracking-wider uppercase border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors touch-manipulation"
          >
            Zrušit
          </button>
          <button
            type="button"
            onClick={() => onPublishNow()}
            disabled={!igStatus?.ready || publishing || (asset.typ === 'REEL' && !asset.video_cesta)}
            title={igStatus?.ready ? 'Odeslat na Instagram hned' : 'Instagram není napojen (Nastavení)'}
            className="h-7 px-3 text-[10px] font-semibold tracking-wider uppercase border border-pink-500/40 text-pink-500 hover:bg-pink-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed touch-manipulation"
          >
            {publishing ? 'Odesílám…' : 'Publikovat hned'}
          </button>
          <button
            type="button"
            onClick={onSchedule}
            disabled={scheduling || !when || (asset.typ === 'REEL' && !asset.video_cesta)}
            title={asset.typ === 'REEL' && !asset.video_cesta ? 'Reel nejdřív sestříhejte — zatím nemá video' : undefined}
            className="h-7 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[10px] uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 touch-manipulation"
          >
            <Check className="w-3 h-3" />
            <span>{scheduling ? 'Plánuji…' : 'Naplánovat'}</span>
          </button>
        </div>
      </Card>
    </div>,
    document.body,
  );
}
