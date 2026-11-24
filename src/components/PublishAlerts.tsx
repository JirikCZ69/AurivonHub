'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RotateCcw, X } from 'lucide-react';

type Alert = {
  key: string; kind: 'FAILED' | 'OVERDUE' | 'STUCK' | 'BLOCKED' | 'OFFER_OK' | 'OFFER_NO' | 'DELIST' | 'EBAY_FAILED'; assetId: number | null;
  title: string; detail: string; retry: boolean; interrupted?: boolean;
  href?: string; hrefLabel?: string;               // odkaz místo „IG Návrhy" (zakázka, inzerát…)
  ack?: { url: string; body: Record<string, unknown> }; // potvrzení se ukládá v Hubu (platí na všech zařízeních)
};

const HIDDEN_KEY = 'aurivon_hidden_alerts';
const readHidden = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); } catch { return []; } };
const writeHidden = (v: string[]) => { try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(v.slice(-50))); } catch { /* bez úložiště */ } };

/**
 * Lišta nahoře na každé stránce Hubu: selhaná / zpožděná publikace na Instagram s důvodem
 * a „Zkusit znovu". Kontroluje se každou minutu a při návratu do aplikace.
 */
export function PublishAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/social/alerts', { cache: 'no-store' });
      if (res.ok) setAlerts((await res.json()).alerts ?? []);
    } catch { /* offline — zkusí příště */ }
  }, []);

  useEffect(() => {
    let alive = true;
    const run = () => { if (alive) refresh(); };
    const t0 = setTimeout(() => { setHidden(readHidden()); run(); }, 0);
    const t = setInterval(run, 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearTimeout(t0); clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [refresh]);

  const retry = async (a: Alert) => {
    if (!a.assetId) return;
    if (a.interrupted && !window.confirm('Publikaci přerušil restart Hubu — příspěvek už na Instagramu být může. Zkontrolovali jste profil a příspěvek tam není?')) return;
    setBusy(a.assetId);
    setResult(null);
    try {
      const res = await fetch('/api/social/publish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId: a.assetId }),
      });
      const data = await res.json().catch(() => ({}));
      setResult(res.ok ? { ok: true, text: 'Odesláno na Instagram.' } : { ok: false, text: data.error || 'Ani druhý pokus nevyšel.' });
    } catch {
      setResult({ ok: false, text: 'Hub neodpověděl — zkuste to za chvíli.' });
    } finally {
      setBusy(null);
      refresh();
      setTimeout(() => setResult(null), 8000);
    }
  };

  const hide = async (a: Alert) => {
    if (a.ack) {
      // Skryje se až po uložení potvrzení, jinak by upozornění zmizelo jen na tomhle zařízení.
      const res = await fetch(a.ack.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a.ack.body) }).catch(() => null);
      if (!res?.ok) { setResult({ ok: false, text: 'Potvrzení se neuložilo, zkuste to znovu.' }); setTimeout(() => setResult(null), 8000); return; }
    }
    const v = [...readHidden(), a.key];
    setHidden(v);
    writeHidden(v);
  };
  const visible = alerts.filter(a => !hidden.includes(a.key));
  if (!visible.length && !result) return null;

  return (
    <div className="flex-shrink-0 border-b border-[var(--border-color)]">
      {visible.map(a => {
        const red = a.kind === 'FAILED' || a.kind === 'BLOCKED' || a.kind === 'OFFER_NO' || a.kind === 'EBAY_FAILED';
        const green = a.kind === 'OFFER_OK';
        const Icon = green ? CheckCircle2 : AlertTriangle;
        return (
          <div
            key={a.key}
            className={`flex items-start gap-2 px-3 sm:px-4 py-1.5 text-[11px] ${green ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : red ? 'bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'}`}
            role="alert"
          >
            <Icon className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" aria-hidden />
            <div className="flex-1 min-w-0">
              <p className="font-semibold leading-tight truncate">{a.title}</p>
              <p className="text-[10px] leading-snug opacity-90 line-clamp-2 break-words">{a.detail}</p>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              {a.retry && (
                <button
                  type="button"
                  onClick={() => retry(a)}
                  disabled={busy !== null}
                  className="h-6 px-2 flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-wider border border-current hover:bg-current/10 disabled:opacity-50 touch-manipulation"
                >
                  <RotateCcw className={`w-3 h-3 ${busy === a.assetId ? 'animate-spin' : ''}`} aria-hidden />
                  {busy === a.assetId ? 'Odesílám…' : 'Zkusit znovu'}
                </button>
              )}
              {a.href ? (
                <a href={a.href} target={a.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="h-6 px-2 flex items-center text-[9.5px] font-semibold uppercase tracking-wider border border-current/40 hover:bg-current/10 touch-manipulation">
                  {a.hrefLabel || 'Otevřít'}
                </a>
              ) : (
                <Link href="/media" className="h-6 px-2 hidden sm:flex items-center text-[9.5px] font-semibold uppercase tracking-wider border border-current/40 hover:bg-current/10">
                  IG Návrhy
                </Link>
              )}
              <button type="button" onClick={() => hide(a)} className="h-6 w-6 flex items-center justify-center hover:bg-current/10 touch-manipulation" title={a.ack ? 'Beru na vědomí' : 'Skrýt (do další chyby)'} aria-label={a.ack ? 'Beru na vědomí' : 'Skrýt upozornění'}>
                <X className="w-3.5 h-3.5" aria-hidden />
              </button>
            </div>
          </div>
        );
      })}
      {result && (
        <p className={`px-3 sm:px-4 py-1 text-[10.5px] font-semibold ${result.ok ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-red-500/10 text-red-600 dark:text-red-400'}`}>
          {result.text}
        </p>
      )}
    </div>
  );
}
