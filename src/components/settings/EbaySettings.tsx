'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, AlertTriangle, ShoppingBag, Loader2, ExternalLink } from 'lucide-react';
import { Card } from '@/components/ui/Card';

type Status = {
  env: 'sandbox' | 'production'; credentials: boolean; connected: boolean; refreshExpiresAt: string | null; ready: boolean; problems: string[];
  settings: { marketplaceId?: string; currency?: string; categoryId?: string; merchantLocationKey?: string; paymentPolicyId?: string; returnPolicyId?: string; fulfillmentPolicyId?: string; department?: string };
};
type Option = { id: string; name: string };
type Setup = { payment: Option[]; return: Option[]; fulfillment: Option[]; locations: Option[]; errors: string[] };
type Msg = { kind: 'ok' | 'error'; text: string } | null;

const inputCls = 'w-full h-9 px-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm';
const labelCls = 'block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1.5';
const btnCls = 'h-9 px-3 text-[10.5px] font-semibold uppercase tracking-widest rounded-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation';

/** Napojení eBay (Sell API): stav, OAuth propojení (souhlas na eBay), výběr marketplace / policies / lokace. */
export function EbaySettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [markets, setMarkets] = useState<Record<string, { label: string }>>({});
  const [form, setForm] = useState<Status['settings']>({});
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [loc, setLoc] = useState({ city: '', postalCode: '', country: 'CZ' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  const apply = (s: Status) => { setStatus(s); setForm(s.settings); };
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/settings/ebay', { cache: 'no-store' });
      const d = await r.json();
      apply(d.status); setMarkets(d.marketplaces || {});
    } catch { setMsg({ kind: 'error', text: 'Nastavení eBay se nepodařilo načíst.' }); }
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    const q = new URLSearchParams(window.location.search).get('ebay');
    if (q) setTimeout(() => setMsg(q === 'ok' ? { kind: 'ok', text: 'Účet eBay propojen.' } : { kind: 'error', text: q === 'denied' ? 'Souhlas na eBay nebyl udělen.' : 'Propojení s eBay se nepovedlo.' }), 0);
    return () => clearTimeout(t);
  }, [load]);

  const post = async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/settings/ebay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Akce se nepovedla');
      if (d.status) apply(d.status);
      if (ok) setMsg({ kind: 'ok', text: ok });
      return d;
    } catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'Chyba' }); return null; }
    finally { setBusy(false); }
  };

  if (!status) return null;
  const sel = (key: keyof Status['settings'], opts: Option[] | undefined, title: string) => (
    <div>
      <label className={labelCls}>{title}</label>
      {opts && opts.length ? (
        <select value={form[key] || ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className={inputCls}>
          <option value="">— vyberte —</option>
          {opts.map(o => <option key={o.id} value={o.id}>{o.name || o.id}</option>)}
        </select>
      ) : (
        <input value={form[key] || ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className={inputCls} placeholder="ID" />
      )}
    </div>
  );

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
        <ShoppingBag className="w-4 h-4 text-blue-500" aria-hidden /> eBay
        <span className={`ml-auto text-[9px] px-1.5 py-0.5 border rounded-sm ${status.env === 'production' ? 'text-red-500 border-red-500/40' : 'text-[var(--text-muted)] border-[var(--border-strong)]'}`}>
          {status.env === 'production' ? 'OSTRÝ' : 'SANDBOX'}
        </span>
      </h2>

      <div className={`text-[11px] flex items-start gap-1.5 ${status.ready ? 'text-emerald-500' : 'text-amber-600 dark:text-amber-400'}`}>
        {status.ready ? <Check className="w-3.5 h-3.5 mt-0.5" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5" />}
        <div>{status.ready ? 'Připraveno k vystavování.' : status.problems.map(p => <p key={p}>{p}</p>)}</div>
      </div>

      {status.credentials && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={async () => { const d = await post({ action: 'connect' }); if (d?.url) window.open(d.url, '_blank', 'noopener'); }} className={`${btnCls} bg-blue-600 hover:bg-blue-500 text-white`}>
              <ExternalLink className="w-3.5 h-3.5" /> {status.connected ? 'Propojit znovu' : 'Propojit eBay'}
            </button>
            {status.connected && (
              <button type="button" disabled={busy} onClick={() => { if (window.confirm('Odpojit účet eBay?')) post({ action: 'disconnect' }, 'Odpojeno.'); }} className={`${btnCls} border border-[var(--border-color)] text-[var(--text-muted)]`}>Odpojit</button>
            )}
          </div>
          {!status.connected && (
            <div className="flex gap-2">
              <input value={code} onChange={e => setCode(e.target.value)} className={inputCls} placeholder="Po souhlasu sem vložte celou adresu stránky, na kterou vás eBay vrátil" />
              <button type="button" disabled={busy || !code.trim()} onClick={() => post({ action: 'code', code }, 'Účet eBay propojen.')} className={`${btnCls} border border-[var(--border-strong)] text-[var(--text-main)]`}>Uložit</button>
            </div>
          )}
          {status.connected && status.refreshExpiresAt && (
            <p className="text-[10px] text-[var(--text-faint)]">Propojení platí do {new Date(status.refreshExpiresAt).toLocaleDateString('cs-CZ')}.</p>
          )}
        </div>
      )}

      {status.connected && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Marketplace</label>
            <select value={form.marketplaceId || ''} onChange={e => setForm({ ...form, marketplaceId: e.target.value })} className={inputCls}>
              <option value="">— vyberte —</option>
              {Object.entries(markets).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Kategorie (31387 = Wristwatches)</label>
            <input value={form.categoryId || ''} onChange={e => setForm({ ...form, categoryId: e.target.value })} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>Oddělení (povinné u hodinek na eBay)</label>
            <select value={form.department || ''} onChange={e => setForm({ ...form, department: e.target.value })} className={inputCls}>
              <option value="">— vyberte —</option>
              <option value="men">Pánské</option>
              <option value="women">Dámské</option>
              <option value="unisex">Unisex</option>
            </select>
          </div>
          {sel('merchantLocationKey', setup?.locations, 'Lokace zboží')}
          {sel('paymentPolicyId', setup?.payment, 'Platební podmínky')}
          {sel('returnPolicyId', setup?.return, 'Podmínky vrácení')}
          {sel('fulfillmentPolicyId', setup?.fulfillment, 'Doprava')}
          {setup && !setup.locations.length && (
            <div className="sm:col-span-2 border border-[var(--border-color)] rounded-sm p-3 space-y-2">
              <p className="text-[10.5px] text-[var(--text-muted)]">Nová lokace zboží (odkud hodinky posíláte). Kupující uvidí jen město a zemi.</p>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_8rem_5rem_auto] gap-2">
                <input value={loc.city} onChange={e => setLoc({ ...loc, city: e.target.value })} className={inputCls} placeholder="Město" />
                <input value={loc.postalCode} onChange={e => setLoc({ ...loc, postalCode: e.target.value })} className={inputCls} placeholder="PSČ" inputMode="numeric" />
                <input value={loc.country} onChange={e => setLoc({ ...loc, country: e.target.value.toUpperCase().slice(0, 2) })} className={inputCls} placeholder="CZ" />
                <button type="button" disabled={busy || !loc.city.trim() || !loc.postalCode.trim() || loc.country.length !== 2}
                  onClick={async () => { const d = await post({ action: 'location', ...loc }, 'Lokace vytvořena.'); if (d?.key) { setSetup({ ...setup, locations: [{ id: d.key, name: `Aurivon ${loc.city}, ${loc.country}` }] }); setForm(f => ({ ...f, merchantLocationKey: d.key })); } }}
                  className={`${btnCls} border border-[var(--border-strong)] text-[var(--text-main)]`}>Vytvořit lokaci</button>
              </div>
            </div>
          )}
          <div className="sm:col-span-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || !form.marketplaceId} onClick={async () => { const d = await post({ action: 'setup', marketplaceId: form.marketplaceId }); if (d) { setSetup(d); if (d.errors?.length) setMsg({ kind: 'error', text: d.errors.join('\n') }); } }} className={`${btnCls} border border-[var(--border-strong)] text-[var(--text-main)]`}>
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Načíst z účtu eBay
            </button>
            <button type="button" disabled={busy} onClick={() => post({ action: 'settings', ...form }, 'Uloženo.')} className={`${btnCls} bg-blue-600 hover:bg-blue-500 text-white`}>Uložit</button>
          </div>
        </div>
      )}

      {msg && (
        <p role="status" className={`text-[11px] flex items-start gap-1.5 whitespace-pre-line ${msg.kind === 'ok' ? 'text-emerald-500' : 'text-red-400'}`}>
          {msg.kind === 'ok' ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />} {msg.text}
        </p>
      )}
      <p className="text-[10px] leading-relaxed text-[var(--text-faint)] border-t border-[var(--border-color)] pt-3">
        Klíče (Client ID, Client Secret, RuName) patří do .env.local jako EBAY_APP_ID, EBAY_CERT_ID, EBAY_RU_NAME; EBAY_ENV=sandbox nebo production.
        Business policies a lokace se zakládají na eBay (Seller Hub → Account → Business policies).
      </p>
    </Card>
  );
}
