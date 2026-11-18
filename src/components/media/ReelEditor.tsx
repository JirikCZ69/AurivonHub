'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Eye, EyeOff, Film, RefreshCw, RotateCcw, Type } from 'lucide-react';
import { HookPicker, parseHooks } from './HookPicker';

/** Texty ve videu upravené hodinářem (MarketingAsset.texty_json). */
export interface ReelTexts { hook?: string; watch?: string; captions?: Record<string, string> }

export interface ReelRenderOptions {
  hookIndex: number;
  template: 'servis' | 'asmr';
  ending: 'card' | 'loop';
  targetSeconds: number;
  texts: ReelTexts;
  refreshHooks?: boolean;
}

interface QcText { kind: string; text: string | null; orig?: string | null; source?: string | null; t?: number | null }
interface Qc { ok: boolean; checks: { name: string; ok: boolean; value: string; expected: string }[]; texts: QcText[] }

export interface ReelEditorAsset {
  id: number;
  hook_index: number;
  kandidati_json?: string | null;
  kontrola_json?: string | null;
  sablona?: string | null;
  zakonceni?: string | null;
  delka_s?: number | null;
  texty_json?: string | null;
  video_cesta?: string | null;
  zakazka?: { znacka: string; model?: string | null } | null;
}

/** Délka příběhu (s) → co uvidí hodinář (hotový reel má navíc úvod a kartu, ~5 s). Musí sedět s DEFAULT_REEL_SECONDS. */
const LENGTHS = [
  { sec: 25, label: '30 s' },
  { sec: 35, label: '40 s' },
  { sec: 55, label: '60 s' },
  { sec: 75, label: '80 s' },
];

const json = <T,>(s: string | null | undefined, fallback: T): T => {
  try { return s ? (JSON.parse(s) as T) : fallback; } catch { return fallback; }
};

/**
 * Jediné místo, kde se reel nastavuje: úvod, délka, konec, texty ve videu.
 * Volby se jen vyberou — video se přestříhá až tlačítkem dole (jedno kliknutí = jeden render).
 */
export function ReelEditor({ asset, busy, onRender }: {
  asset: ReelEditorAsset;
  busy: boolean;
  onRender: (opts: ReelRenderOptions) => void;
}) {
  const qc = json<Qc | null>(asset.kontrola_json, null);
  const saved = json<ReelTexts>(asset.texty_json, {});
  const { stored } = parseHooks(asset.kandidati_json);
  const defaultWatch = [asset.zakazka?.znacka, asset.zakazka?.model].filter(Boolean).join(' ');

  const [hookIndex, setHookIndex] = useState(asset.hook_index ?? 0);
  const [template, setTemplate] = useState<'servis' | 'asmr'>(asset.sablona === 'asmr' ? 'asmr' : 'servis');
  const [ending, setEnding] = useState<'card' | 'loop'>(asset.zakonceni === 'loop' ? 'loop' : 'card');
  const [seconds, setSeconds] = useState<number>(asset.delka_s ?? 55);
  const [hookText, setHookText] = useState<string | undefined>(saved.hook);
  const [watch, setWatch] = useState<string | undefined>(saved.watch);
  const [captions, setCaptions] = useState<Record<string, string>>(saved.captions ?? {});
  const [showQc, setShowQc] = useState(false);
  const [showTexts, setShowTexts] = useState(false);

  // Kapitoly v posledním videu (podle původního textu) + skryté, které ve videu už nejsou.
  const chapterRows = useMemo(() => {
    const rows: { orig: string; t: number | null }[] = [];
    for (const t of qc?.texts ?? []) {
      if (t.kind !== 'caption') continue;
      const orig = (t.orig || t.text || '').trim();
      if (orig && !rows.some(r => r.orig === orig)) rows.push({ orig, t: t.t ?? null });
    }
    for (const orig of Object.keys(saved.captions ?? {})) {
      if (!rows.some(r => r.orig === orig)) rows.push({ orig, t: null });
    }
    return rows;
  }, [qc, saved.captions]);

  const hookSuggestion = stored?.hooks[hookIndex]?.source === 'gemini' ? stored.hooks[hookIndex]?.text ?? '' : '';
  const hookValue = hookText ?? hookSuggestion;
  const watchValue = watch ?? defaultWatch;

  const cleanCaptions = Object.fromEntries(Object.entries(captions).map(([k, v]) => [k, v.trim()]));
  const texts: ReelTexts = {
    ...(hookText !== undefined ? { hook: hookText.trim() } : {}),
    ...(watch !== undefined ? { watch: watch.trim() } : {}),
    ...(Object.keys(cleanCaptions).length ? { captions: cleanCaptions } : {}),
  };
  const editedCount = Object.keys(captions).length + (hookText !== undefined ? 1 : 0) + (watch !== undefined ? 1 : 0);
  const changed =
    hookIndex !== asset.hook_index ||
    template !== (asset.sablona === 'asmr' ? 'asmr' : 'servis') ||
    ending !== (asset.zakonceni === 'loop' ? 'loop' : 'card') ||
    seconds !== (asset.delka_s ?? 55) ||
    JSON.stringify(texts) !== JSON.stringify(saved);

  const render = (refreshHooks = false) => onRender({ hookIndex, template, ending, targetSeconds: seconds, texts, refreshHooks });

  const pill = (active: boolean) =>
    `h-8 px-3 text-[10.5px] border rounded-sm transition-colors touch-manipulation disabled:opacity-50 ${
      active ? 'border-pink-500 bg-pink-500/10 text-[var(--text-main)] font-semibold' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
    }`;
  const label = 'text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold';
  const input = 'flex-1 min-w-0 h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-pink-500 rounded-sm disabled:opacity-50';

  return (
    <div className="space-y-4">
      {/* 1. Úvod */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className={label}>1. Úvodní záběr</span>
          {stored && (
            <button type="button" onClick={() => render(true)} disabled={busy}
              title="Znovu najde 3 úvodní záběry a přestříhá video s nejlepším"
              className="text-[9px] uppercase tracking-wider text-[var(--text-faint)] hover:text-[var(--text-main)] disabled:opacity-50">
              Hledat znovu
            </button>
          )}
        </div>
        <HookPicker json={asset.kandidati_json} selected={hookIndex} current={asset.video_cesta ? asset.hook_index : null}
          disabled={busy} onPick={i => { setHookIndex(i); setHookText(undefined); }} />
      </section>

      {/* 2. Délka a konec */}
      <section className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="col-span-2 space-y-1.5">
          <span className={label}>2. Délka</span>
          <div className="flex flex-wrap gap-1.5">
            {LENGTHS.map(l => (
              <button key={l.sec} type="button" disabled={busy} onClick={() => setSeconds(l.sec)} className={pill(seconds === l.sec)}>{l.label}</button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className={label}>3. Styl</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={busy} onClick={() => setTemplate('servis')} className={pill(template === 'servis')} title="Dynamický příběh s kapitolami">Servis</button>
            <button type="button" disabled={busy} onClick={() => setTemplate('asmr')} className={pill(template === 'asmr')} title="Delší klidné záběry, zvuk vede">ASMR</button>
          </div>
        </div>
        <div className="space-y-1.5">
          <span className={label}>Konec</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={busy} onClick={() => setEnding('card')} className={pill(ending === 'card')} title="Závěrečná karta s emblémem a názvem hodinek">Karta</button>
            <button type="button" disabled={busy} onClick={() => setEnding('loop')} className={pill(ending === 'loop')} title="Konec plynule navazuje na začátek">Smyčka</button>
          </div>
        </div>
      </section>

      {/* 4. Texty ve videu — rozbalovací jako kontrola kvality */}
      <section className="border border-[var(--border-color)]">
        <button type="button" onClick={() => setShowTexts(s => !s)} aria-expanded={showTexts}
          className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-[10px] font-semibold text-[var(--text-main)]">
          <span className="flex items-center gap-1.5 min-w-0">
            <Type className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden />
            <span className="truncate">4. Texty ve videu · {chapterRows.length} {chapterRows.length === 1 ? 'kapitola' : chapterRows.length >= 2 && chapterRows.length <= 4 ? 'kapitoly' : 'kapitol'}</span>
            {editedCount > 0 && <span className="text-amber-500 font-normal flex-shrink-0">· upraveno {editedCount}</span>}
          </span>
          <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${showTexts ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {showTexts && <div className="px-2.5 pb-2.5 space-y-2">
        <div className="space-y-1.5">
          <TextRow label="Úvod" value={hookValue} placeholder="bez textu" disabled={busy}
            onChange={v => setHookText(v)} onReset={hookText !== undefined ? () => setHookText(undefined) : undefined} inputCls={input} />
          {chapterRows.map(r => {
            const v = captions[r.orig];
            const hidden = v !== undefined && v.trim() === '';
            return (
              <div key={r.orig} className="flex items-center gap-1.5">
                <span className="w-14 flex-shrink-0 text-[9.5px] text-[var(--text-faint)] font-mono">{r.t != null ? `${Math.round(r.t)} s` : 'kapitola'}</span>
                <input value={v ?? r.orig} disabled={busy} maxLength={60}
                  onChange={e => setCaptions(c => {
                    const n = { ...c };
                    if (e.target.value === r.orig) delete n[r.orig]; else n[r.orig] = e.target.value;
                    return n;
                  })}
                  aria-label={`Text kapitoly ${r.orig}`}
                  className={`${input} ${hidden ? 'line-through' : ''}`} placeholder={hidden ? `${r.orig} (skryto)` : r.orig} />
                <button type="button" disabled={busy}
                  onClick={() => setCaptions(c => {
                    const n = { ...c };
                    if (hidden) delete n[r.orig]; else n[r.orig] = '';
                    return n;
                  })}
                  title={hidden ? 'Zobrazit text ve videu' : 'Skrýt text ve videu'} aria-label={hidden ? 'Zobrazit' : 'Skrýt'}
                  className={`h-8 w-8 flex items-center justify-center border rounded-sm flex-shrink-0 ${hidden ? 'border-amber-500/50 text-amber-500' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}>
                  {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                {v !== undefined && !hidden && v !== r.orig && (
                  <button type="button" disabled={busy} onClick={() => setCaptions(c => { const n = { ...c }; delete n[r.orig]; return n; })}
                    title="Vrátit původní text" aria-label="Vrátit původní text"
                    className="h-8 w-8 flex items-center justify-center border border-[var(--border-color)] text-[var(--text-muted)] rounded-sm flex-shrink-0">
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
          {!chapterRows.length && asset.video_cesta && (
            <p className="text-[10px] text-[var(--text-faint)]">Video nemá žádné kapitoly.</p>
          )}
          {ending === 'card' && (
            <TextRow label="Konec" value={watchValue} placeholder="bez názvu hodinek" disabled={busy}
              onChange={v => setWatch(v)} onReset={watch !== undefined ? () => setWatch(undefined) : undefined} inputCls={input} />
          )}
        </div>
        <p className="text-[9.5px] text-[var(--text-faint)]">Prázdný text = bez textu. Oko skryje kapitolu.</p>
        </div>}
      </section>

      {/* Přestříhat */}
      <div className="space-y-1.5">
        <button type="button" onClick={() => render()} disabled={busy}
          className="w-full h-10 bg-pink-600 hover:bg-pink-500 disabled:opacity-50 text-white text-[10.5px] font-semibold uppercase tracking-[0.15em] rounded-sm flex items-center justify-center gap-2 touch-manipulation">
          {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
          {busy ? 'Stříhám video…' : asset.video_cesta ? 'Přestříhat video' : 'Sestříhat video'}
        </button>
        <p className="text-[9.5px] text-center text-[var(--text-faint)]">
          {busy ? 'Trvá asi 5–10 minut, stránku můžete zavřít.'
            : asset.video_cesta && changed ? 'Máte neuložené změny — projeví se po přestříhání (asi 5–10 minut).'
            : 'Střih trvá asi 5–10 minut. Bere i nové údaje ze zakázky (název hodinek).'}
        </p>
      </div>

      {/* Kontrola kvality */}
      {qc && (
        <div className="border border-[var(--border-color)]">
          <button type="button" onClick={() => setShowQc(s => !s)}
            className={`w-full px-2.5 py-2 flex items-center justify-between text-[10px] font-semibold ${qc.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
            <span className="flex items-center gap-1.5">
              {qc.ok ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> : <AlertTriangle className="w-3.5 h-3.5" aria-hidden />}
              {qc.ok ? 'Kontrola kvality v pořádku' : `Kontrola kvality: ${qc.checks.filter(c => !c.ok).length}× upozornění`}
            </span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showQc ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {showQc && (
            <ul className="px-2.5 pb-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
              {qc.checks.map(c => (
                <li key={c.name} className={`text-[9.5px] ${c.ok ? 'text-[var(--text-muted)]' : 'text-amber-500'}`} title={`Očekáváno: ${c.expected}`}>
                  {c.ok ? '✓' : '✗'} {c.name}: <span className="font-mono">{c.value}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function TextRow({ label, value, placeholder, disabled, onChange, onReset, inputCls }: {
  label: string; value: string; placeholder: string; disabled: boolean;
  onChange: (v: string) => void; onReset?: () => void; inputCls: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-14 flex-shrink-0 text-[9.5px] text-[var(--text-faint)] uppercase tracking-wider">{label}</span>
      <input value={value} disabled={disabled} maxLength={40} placeholder={placeholder} aria-label={`Text: ${label}`}
        onChange={e => onChange(e.target.value)} className={inputCls} />
      {onReset && (
        <button type="button" disabled={disabled} onClick={onReset} title="Vrátit původní text" aria-label="Vrátit původní text"
          className="h-8 w-8 flex items-center justify-center border border-[var(--border-color)] text-[var(--text-muted)] rounded-sm flex-shrink-0">
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
