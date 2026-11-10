'use client';

import { useEffect, useState } from 'react';
import { Settings, Camera, KeyRound, Check, AlertTriangle, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';

type IgSettings = {
  status: { ready: boolean; problems: string[]; daysRemaining: number | null; publishedToday: number; dailyLimit: number };
  accountId: string;
  tokenHint: string | null;
  tokenExpiresAt: string | null;
  dailyLimit: number;
};

type Msg = { kind: 'ok' | 'error'; text: string } | null;

const inputCls = 'w-full h-9 px-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm';
const labelCls = 'block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1.5';

function Feedback({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p role="status" className={`text-[11px] flex items-center gap-1.5 ${msg.kind === 'ok' ? 'text-emerald-500' : 'text-red-400'}`}>
      {msg.kind === 'ok' ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />} {msg.text}
    </p>
  );
}

export default function SettingsPage() {
  const [ig, setIg] = useState<IgSettings | null>(null);
  const [accountId, setAccountId] = useState('');
  const [token, setToken] = useState('');
  const [expires, setExpires] = useState('');
  const [limit, setLimit] = useState('1');
  const [igMsg, setIgMsg] = useState<Msg>(null);
  const [igSaving, setIgSaving] = useState(false);

  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwNew2, setPwNew2] = useState('');
  const [pwMsg, setPwMsg] = useState<Msg>(null);
  const [pwSaving, setPwSaving] = useState(false);

  const applyIg = (d: IgSettings) => {
    setIg(d);
    setAccountId(d.accountId || '');
    setExpires(d.tokenExpiresAt ? d.tokenExpiresAt.slice(0, 10) : '');
    setLimit(String(d.dailyLimit || 1));
  };

  useEffect(() => {
    fetch('/api/settings/instagram').then(r => r.json()).then(applyIg).catch(() => setIgMsg({ kind: 'error', text: 'Nastavení se nepodařilo načíst.' }));
  }, []);

  const saveIg = async (e: React.FormEvent) => {
    e.preventDefault();
    setIgSaving(true);
    setIgMsg(null);
    try {
      const res = await fetch('/api/settings/instagram', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, accessToken: token, tokenExpiresAt: expires || null, dailyLimit: Number(limit) }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Uložení selhalo');
      setToken('');
      applyIg(await fetch('/api/settings/instagram').then(r => r.json()));
      setIgMsg({ kind: 'ok', text: 'Uloženo.' });
    } catch (err) {
      setIgMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Uložení selhalo' });
    } finally {
      setIgSaving(false);
    }
  };

  const savePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (pwNew !== pwNew2) return setPwMsg({ kind: 'error', text: 'Nová hesla se neshodují.' });
    setPwSaving(true);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Změna hesla selhala');
      setPwCurrent(''); setPwNew(''); setPwNew2('');
      setPwMsg({ kind: 'ok', text: 'Heslo bylo změněno.' });
    } catch (err) {
      setPwMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Změna hesla selhala' });
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-4xl mx-auto space-y-4 sm:space-y-6">
      <div className="flex items-center gap-2.5 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <Settings className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400" aria-hidden />
        <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.2em] uppercase text-[var(--text-main)]">Nastavení</h1>
      </div>

      {/* INSTAGRAM */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
          <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
            <Camera className="w-4 h-4 text-pink-500" aria-hidden /> Instagram (Meta Graph API)
          </h2>
          {ig && (
            <span className={`text-[9px] uppercase tracking-widest px-2 py-0.5 border ${ig.status.ready ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10' : 'text-amber-500 border-amber-500/30 bg-amber-500/10'}`}>
              {ig.status.ready ? 'Připraveno' : 'Nenapojeno'}
            </span>
          )}
        </div>

        {ig && !ig.status.ready && (
          <ul className="text-[11px] text-amber-600 dark:text-amber-300 space-y-1 list-disc pl-4">
            {ig.status.problems.map(p => <li key={p}>{p}</li>)}
          </ul>
        )}

        <form onSubmit={saveIg} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="igAccount" className={labelCls}>Instagram Business Account ID</label>
            <input id="igAccount" value={accountId} onChange={e => setAccountId(e.target.value)} inputMode="numeric" className={`${inputCls} font-mono`} placeholder="např. 17841400000000000" />
          </div>
          <div>
            <label htmlFor="igToken" className={labelCls}>Long-lived access token {ig?.tokenHint && <span className="normal-case tracking-normal font-normal">(uložen {ig.tokenHint})</span>}</label>
            <input id="igToken" type="password" value={token} onChange={e => setToken(e.target.value)} className={`${inputCls} font-mono`} placeholder={ig?.tokenHint ? 'Ponechte prázdné = beze změny' : 'EAAG…'} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="igExpires" className={labelCls}>Token platí do</label>
            <input id="igExpires" type="date" value={expires} onChange={e => setExpires(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="igLimit" className={labelCls}>Max. publikací za den</label>
            <input id="igLimit" type="number" min={1} max={10} value={limit} onChange={e => setLimit(e.target.value)} className={inputCls} />
            <p className="text-[9.5px] text-[var(--text-faint)] mt-1">PRD doporučuje 1 Reel za 24 h (ochrana proti shadowbanu).</p>
          </div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3 pt-1">
            <button type="submit" disabled={igSaving} className="h-9 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10.5px] font-semibold uppercase tracking-widest rounded-sm flex items-center gap-1.5">
              {igSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Uložit
            </button>
            <Feedback msg={igMsg} />
          </div>
        </form>

        <p className="text-[10px] leading-relaxed text-[var(--text-faint)] border-t border-[var(--border-color)] pt-3">
          Meta si video stahuje sama, proto musí být Hub dostupný přes veřejnou HTTPS adresu (např. Tailscale Funnel nebo Cloudflare Tunnel).
          Tuto adresu nastavte v <code className="font-mono">.env.local</code> jako <code className="font-mono">PUBLIC_MEDIA_BASE_URL</code> a restartujte server.
          Automatická obnova tokenu potřebuje <code className="font-mono">META_APP_ID</code> a <code className="font-mono">META_APP_SECRET</code>.
        </p>
      </Card>

      {/* HESLO */}
      <Card className="p-4 sm:p-5 space-y-4">
        <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
          <KeyRound className="w-4 h-4 text-blue-400" aria-hidden /> Změna hesla
        </h2>
        <form onSubmit={savePw} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="pwCurrent" className={labelCls}>Současné heslo</label>
            <input id="pwCurrent" type="password" value={pwCurrent} onChange={e => setPwCurrent(e.target.value)} className={inputCls} autoComplete="current-password" required />
          </div>
          <div>
            <label htmlFor="pwNew" className={labelCls}>Nové heslo (min. 10 znaků)</label>
            <input id="pwNew" type="password" value={pwNew} onChange={e => setPwNew(e.target.value)} className={inputCls} autoComplete="new-password" required minLength={10} />
          </div>
          <div>
            <label htmlFor="pwNew2" className={labelCls}>Nové heslo znovu</label>
            <input id="pwNew2" type="password" value={pwNew2} onChange={e => setPwNew2(e.target.value)} className={inputCls} autoComplete="new-password" required minLength={10} />
          </div>
          <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pwSaving} className="h-9 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10.5px] font-semibold uppercase tracking-widest rounded-sm flex items-center gap-1.5">
              {pwSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Změnit heslo
            </button>
            <Feedback msg={pwMsg} />
          </div>
        </form>
      </Card>
    </div>
  );
}
