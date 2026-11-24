'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Lock, KeyRound, Loader2 } from 'lucide-react';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/auth/login')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => {
        setSetupRequired(Boolean(d.setupRequired));
        if (!d.configured) setError('Server nemá nastavený AUTH_SECRET v .env.local.');
      })
      .catch(() => setError('Server neodpovídá.'));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupRequired && password !== password2) {
      setError('Hesla se neshodují.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(setupRequired ? { password, setupCode } : { password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Přihlášení selhalo.');
      const next = params.get('next');
      // Jen interní cesty — žádné přesměrování na cizí doménu.
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Přihlášení selhalo.');
      setBusy(false);
    }
  };

  const inputCls = 'w-full pl-10 pr-4 h-11 bg-[var(--bg-main)] border border-[var(--border-strong)] focus:outline-none focus:border-blue-500 text-[var(--text-main)] text-sm transition-colors rounded-sm';

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {setupRequired && (
        <div className="p-3 border border-amber-500/30 bg-amber-500/10 text-[11px] leading-relaxed text-amber-600 dark:text-amber-300">
          První spuštění: nastavte heslo do Hubu. Instalační kód najdete v souboru <code className="font-mono">.env.local</code> (řádek <code className="font-mono">HUB_SETUP_CODE</code>).
        </div>
      )}

      {setupRequired && (
        <div className="space-y-1.5">
          <label htmlFor="setupCode" className="text-[10px] uppercase tracking-widest font-semibold text-[var(--text-muted)]">Instalační kód</label>
          <div className="relative">
            <KeyRound className="w-4 h-4 absolute left-3 top-3.5 text-[var(--text-muted)]" aria-hidden />
            <input id="setupCode" value={setupCode} onChange={e => setSetupCode(e.target.value)} className={`${inputCls} font-mono uppercase`} autoComplete="one-time-code" required />
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="password" className="text-[10px] uppercase tracking-widest font-semibold text-[var(--text-muted)]">
          {setupRequired ? 'Nové heslo (min. 10 znaků)' : 'Heslo'}
        </label>
        <div className="relative">
          <Lock className="w-4 h-4 absolute left-3 top-3.5 text-[var(--text-muted)]" aria-hidden />
          <input
            id="password"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            className={inputCls}
            autoComplete={setupRequired ? 'new-password' : 'current-password'}
            autoFocus
            required
          />
        </div>
      </div>

      {setupRequired && (
        <div className="space-y-1.5">
          <label htmlFor="password2" className="text-[10px] uppercase tracking-widest font-semibold text-[var(--text-muted)]">Heslo znovu</label>
          <div className="relative">
            <Lock className="w-4 h-4 absolute left-3 top-3.5 text-[var(--text-muted)]" aria-hidden />
            <input id="password2" type="password" value={password2} onChange={e => setPassword2(e.target.value)} className={inputCls} autoComplete="new-password" required />
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-red-500 dark:text-red-400">{error}</p>}

      <button
        type="submit"
        disabled={busy || setupRequired === null || !password}
        className="w-full h-11 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold uppercase tracking-widest transition-colors rounded-sm flex items-center justify-center gap-2"
      >
        {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
        {setupRequired ? 'Nastavit heslo a vstoupit' : 'Vstoupit do Hubu'}
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="min-h-[100dvh] bg-[var(--bg-main)] flex flex-col justify-center items-center px-4 py-8">
      <div className="w-full max-w-sm bg-[var(--bg-card)] border border-[var(--border-color)] p-6 sm:p-8 shadow-2xl">
        <div className="flex flex-col items-center mb-7">
          <h1 className="text-2xl font-light tracking-[0.3em] text-[var(--text-main)] uppercase mb-1.5">Aurivon</h1>
          <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)]">Atelier Hub</p>
        </div>
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
