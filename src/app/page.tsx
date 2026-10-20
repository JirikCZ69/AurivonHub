import Link from 'next/link';
import { Lock } from 'lucide-react';

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-[var(--bg-main)]  flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-sm bg-[var(--bg-card)]  border border-[var(--border-color)]  p-8 shadow-2xl">
        <div className="flex flex-col items-center mb-8">
          <h1 className="text-2xl font-light tracking-[0.3em] text-[var(--text-main)]  uppercase mb-2">Aurivon</h1>
          <p className="text-xs uppercase tracking-widest text-[var(--text-faint)]">Hub & CMS</p>
        </div>
        
        <form className="space-y-6">
          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest font-semibold text-[var(--text-muted)] ">Přístupový kód</label>
            <div className="relative">
              <Lock className="w-4 h-4 absolute left-3 top-3 text-[var(--text-muted)]" />
              <input 
                type="password" 
                className="w-full pl-10 pr-4 py-2 bg-[var(--bg-main)]  border border-[var(--border-strong)]  focus:outline-none focus:border-[var(--border-color)] dark:focus:border-[var(--border-color)] text-[var(--text-main)]  transition-colors"
                placeholder="••••••••"
              />
            </div>
          </div>
          
          <Link href="/dashboard" className="block w-full text-center py-3 bg-[var(--bg-card)]  text-[var(--text-main)]  text-xs font-bold uppercase tracking-widest hover:bg-[var(--bg-hover)]  transition-colors">
            Vstoupit do Hubu
          </Link>
        </form>
      </div>
      <div className="mt-8 text-xs text-[var(--text-muted)] tracking-widest uppercase">
        Autorizovaný přístup pouze
      </div>
    </div>
  );
}
