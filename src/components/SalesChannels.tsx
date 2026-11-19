'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Copy, Download, ExternalLink, Gavel, ShoppingBag, Sparkles } from 'lucide-react';
import { Card } from '@/components/ui/Card';

type Param = { label: string; value: string; note?: string };
type AukroListing = {
  ready: boolean; missing: string[]; title: string; category: string; params: Param[];
  price: number | null; description: string; photos: { id: number; url: string; name: string }[];
};
type AukroState = { vystaveno: boolean; url: string | null; vystavenoKdy: string | null; stazenoKdy: string | null; stav: string };
type EbayStatus = { env: string; ready: boolean; connected: boolean; problems: string[]; settings: { currency?: string; marketplaceId?: string } };
type EbayPreview = {
  ready: boolean; missing: string[]; sku: string; title: string; description: string; aspects: Record<string, string[]>;
  photoIds: number[]; price: number | null; currency: string | null; marketplaceId: string | null; alreadyListed: string | null;
};
type EbayListing = { itemId: string | null; offerId: string | null; stav: string | null; chyba: string | null; stav_zakazky: string };

/** Kopírování i bez HTTPS (iPhone v síti přes http://) — záložně přes skrytou textarea. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* zkusí se záloha */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

const btn = 'h-8 px-2.5 text-[10px] font-semibold tracking-[0.1em] uppercase rounded-sm flex items-center justify-center gap-1.5 disabled:opacity-50 touch-manipulation border transition-colors';
const ghost = `${btn} bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`;
const primary = `${btn} bg-blue-600 hover:bg-blue-500 text-white border-blue-600`;
const input = 'w-full px-2 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm';
const label = 'block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1';

function CopyBtn({ text, small, label = 'Kopírovat' }: { text: string; small?: boolean; label?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'err'>('idle');
  return (
    <button
      type="button"
      onClick={async () => { setState((await copyText(text)) ? 'ok' : 'err'); setTimeout(() => setState('idle'), 1800); }}
      disabled={!text}
      className={`${small ? 'h-7 px-2' : 'h-8 px-2.5'} flex-shrink-0 text-[9.5px] font-semibold uppercase tracking-wider rounded-sm border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] flex items-center gap-1 touch-manipulation disabled:opacity-40`}
      title={label}
    >
      {state === 'ok' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
      {state === 'ok' ? 'Hotovo' : state === 'err' ? 'Nejde' : label}
    </button>
  );
}

function Missing({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="p-2.5 border border-red-500/40 bg-red-500/5 text-red-600 dark:text-red-400 rounded-sm text-[11px] flex gap-2">
      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
      <div><strong className="font-semibold">Inzerát zatím nejde připravit — chybí:</strong> {items.join(', ')}.</div>
    </div>
  );
}

// ── Aukro ────────────────────────────────────────────────────────────────────

function AukroSection({ orderId, orderState }: { orderId: number; orderState: string }) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<AukroListing | null>(null);
  const [state, setState] = useState<AukroState | null>(null);
  const [desc, setDesc] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/orders/${orderId}/aukro`, { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok) { setMsg({ ok: false, text: d.error || 'Nepodařilo se načíst' }); return; }
    setListing(d.listing); setState(d.state); setDesc(d.listing.description); setUrl(d.state.url || '');
  }, [orderId]);

  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const post = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/aukro`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Akce se nepovedla');
      setMsg({ ok: true, text: ok });
      return d;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' }); return null; }
    finally { setBusy(false); }
  };

  if (!listing || !state) return null;
  const forSale = orderState === 'Na prodej';
  if (!forSale && !state.vystaveno) return null;

  const all = [
    `NÁZEV:\n${listing.title}`, `KATEGORIE (návrh):\n${listing.category}`,
    `CENA:\n${listing.price ? `${listing.price.toLocaleString('cs-CZ')} Kč` : ''}`,
    `PARAMETRY:\n${listing.params.filter(p => p.value).map(p => `${p.label}: ${p.value}`).join('\n')}`,
    `POPIS:\n${desc}`,
  ].join('\n\n');

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5"><Gavel className="w-3.5 h-3.5 text-amber-500" /> Aukro</h3>
        {state.vystaveno ? (
          <span className="text-[9.5px] font-semibold uppercase tracking-wider px-2 py-0.5 border rounded-sm text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10">
            Na Aukru od {state.vystavenoKdy ? new Date(state.vystavenoKdy).toLocaleDateString('cs-CZ') : '—'}
          </span>
        ) : (
          <button type="button" onClick={() => setOpen(v => !v)} className={open ? ghost : primary}>
            <Gavel className="w-3.5 h-3.5" /> {open ? 'Skrýt' : 'Inzerát na Aukro'}
          </button>
        )}
      </div>

      {state.vystaveno && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {state.url && <a href={state.url} target="_blank" rel="noreferrer" className={ghost}><ExternalLink className="w-3.5 h-3.5" /> Inzerát</a>}
          <button type="button" onClick={() => setOpen(v => !v)} className={ghost}>{open ? 'Skrýt texty' : 'Zobrazit texty'}</button>
          <button type="button" disabled={busy} onClick={async () => { if (window.confirm('Označit, že inzerát na Aukru už neběží?')) { await post({ action: 'unmark' }, 'Odznačeno.'); load(); } }} className={ghost}>Inzerát skončil</button>
        </div>
      )}

      {open && (
        <div className="space-y-3">
          <Missing items={listing.missing} />
          {listing.ready && (
            <>
              <div>
                <span className={label}>Název <span className={listing.title.length > 70 ? 'text-red-500' : ''}>({listing.title.length}/70)</span></span>
                <div className="flex gap-1.5 items-start"><p className="flex-1 min-w-0 text-xs font-medium text-[var(--text-main)] break-words py-1.5">{listing.title}</p><CopyBtn text={listing.title} small /></div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <span className={label}>Kategorie (návrh — ověřte)</span>
                  <div className="flex gap-1.5 items-start"><p className="flex-1 min-w-0 text-xs text-[var(--text-main)] py-1.5">{listing.category}</p><CopyBtn text={listing.category} small /></div>
                </div>
                <div>
                  <span className={label}>Cena (Kup teď)</span>
                  <div className="flex gap-1.5 items-start"><p className="flex-1 text-xs font-mono font-semibold text-[var(--text-main)] py-1.5">{listing.price?.toLocaleString('cs-CZ')} Kč</p><CopyBtn text={String(listing.price ?? '')} small /></div>
                </div>
              </div>
              <div>
                <span className={label}>Parametry</span>
                <ul className="divide-y divide-[var(--border-color)] border border-[var(--border-color)] rounded-sm">
                  {listing.params.map(p => (
                    <li key={p.label} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                      <span className="w-28 flex-shrink-0 text-[10px] uppercase tracking-wider text-[var(--text-faint)]">{p.label}</span>
                      <span className="flex-1 min-w-0 break-words">
                        {p.value ? <span className="text-[var(--text-main)]">{p.value}</span> : <span className="text-amber-600 dark:text-amber-400">—</span>}
                        {p.note && <span className="block text-[9.5px] text-[var(--text-faint)]">{p.note}</span>}
                      </span>
                      {p.value && <CopyBtn text={p.value} small />}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className={label}>Popis (jen z dat zakázky a vibrografu)</span>
                  <div className="flex gap-1.5">
                    <button type="button" disabled={busy} onClick={async () => { const d = await post({ action: 'refine' }, 'Text doladěn — zkontrolujte ho.'); if (d?.description) setDesc(d.description); }} className="h-7 px-2 text-[9.5px] font-semibold uppercase tracking-wider rounded-sm border border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] flex items-center gap-1" title="Volitelné — spotřebuje 1 dotaz Gemini">
                      <Sparkles className="w-3 h-3" /> Doladit (AI)
                    </button>
                    {desc !== listing.description && <button type="button" onClick={() => setDesc(listing.description)} className="h-7 px-2 text-[9.5px] uppercase tracking-wider rounded-sm border border-[var(--border-color)] text-[var(--text-muted)]">Původní</button>}
                    <CopyBtn text={desc} small />
                  </div>
                </div>
                <textarea value={desc} onChange={e => setDesc(e.target.value)} rows={10} className={`${input} font-sans leading-relaxed resize-y`} />
              </div>
              <div>
                <span className={label}>Fotky ({listing.photos.length}) — v pořadí jako v galerii</span>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  <a href={`/api/orders/${orderId}/aukro/photos`} className={primary}><Download className="w-3.5 h-3.5" /> Stáhnout vše (ZIP)</a>
                  <CopyBtn text={all} label="Kopírovat celý text" />
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {listing.photos.map((p, i) => (
                    <a key={p.id} href={`/api/orders/${orderId}/aukro/photos?photo=${p.id}`} className="relative block aspect-square border border-[var(--border-color)] rounded-sm overflow-hidden group" title={`Stáhnout ${p.name}`}>
                      <img src={p.url} alt={p.name} className="w-full h-full object-cover" loading="lazy" />
                      <span className="absolute top-0.5 left-0.5 text-[9px] font-mono bg-black/60 text-white px-1 rounded-sm">{i + 1}</span>
                      <Download className="absolute bottom-1 right-1 w-3.5 h-3.5 text-white drop-shadow" />
                    </a>
                  ))}
                </div>
                <p className="text-[9.5px] text-[var(--text-faint)] mt-1">Na iPhonu: ZIP se uloží do Souborů (klepnutím rozbalíte); jednotlivou fotku podržte → Přidat do Fotek.</p>
              </div>
              {!state.vystaveno && (
                <div className="pt-2 border-t border-[var(--border-color)] space-y-1.5">
                  <span className={label}>Po vystavení na Aukru</span>
                  <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Odkaz na inzerát (volitelné) https://aukro.cz/…" className={input} inputMode="url" />
                  <button type="button" disabled={busy} onClick={async () => { if (await post({ action: 'mark', url }, 'Označeno — po prodeji vám lišta připomene stažení.')) load(); }} className={`${primary} w-full sm:w-auto`}>
                    <Check className="w-3.5 h-3.5" /> Vystaveno na Aukru
                  </button>
                </div>
              )}
              {state.vystaveno && (
                <div className="flex gap-1.5">
                  <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://aukro.cz/…" className={input} inputMode="url" />
                  <button type="button" disabled={busy || url === (state.url || '')} onClick={async () => { if (await post({ action: 'mark', url }, 'Odkaz uložen.')) load(); }} className={ghost}>Uložit</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {msg && <p className={`text-[11px] ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{msg.text}</p>}
    </div>
  );
}

// ── eBay ─────────────────────────────────────────────────────────────────────

const ebayItemUrl = (env: string, marketplace: string | undefined, id: string) => {
  if (env !== 'production') return `https://sandbox.ebay.com/itm/${id}`;
  const host: Record<string, string> = { EBAY_DE: 'www.ebay.de', EBAY_GB: 'www.ebay.co.uk', EBAY_US: 'www.ebay.com', EBAY_AT: 'www.ebay.at' };
  return `https://${host[marketplace || ''] || 'www.ebay.com'}/itm/${id}`;
};

function EbaySection({ orderId, orderState }: { orderId: number; orderState: string }) {
  const [status, setStatus] = useState<EbayStatus | null>(null);
  const [preview, setPreview] = useState<EbayPreview | null>(null);
  const [listing, setListing] = useState<EbayListing | null>(null);
  const [price, setPrice] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async (p?: string) => {
    const res = await fetch(`/api/orders/${orderId}/ebay${p ? `?price=${encodeURIComponent(p)}` : ''}`, { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok) { setMsg({ ok: false, text: d.error || 'Nepodařilo se načíst' }); return; }
    setStatus(d.status); setPreview(d.preview); setListing(d.listing);
  }, [orderId]);
  useEffect(() => { const t = setTimeout(() => load(), 0); return () => clearTimeout(t); }, [load]);

  const post = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/ebay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Akce se nepovedla');
      setMsg({ ok: true, text: ok });
      return d;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' }); return null; }
    finally { setBusy(false); load(price); }
  };

  if (!status || !preview || !listing) return null;
  const forSale = orderState === 'Na prodej';
  if (!forSale && !listing.itemId) return null;
  const envLabel = status.env === 'production' ? 'OSTRÝ eBay' : 'sandbox (test)';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5"><ShoppingBag className="w-3.5 h-3.5 text-blue-500" /> eBay</h3>
        <span className={`text-[9.5px] font-semibold uppercase tracking-wider px-2 py-0.5 border rounded-sm ${status.env === 'production' ? 'text-red-600 dark:text-red-400 border-red-500/40' : 'text-[var(--text-muted)] border-[var(--border-strong)]'}`}>{envLabel}</span>
      </div>

      {listing.itemId ? (
        <div className="space-y-2 text-[11px]">
          <p>Vystaveno: listing <span className="font-mono">{listing.itemId}</span>{listing.stav === 'PUBLISHED' ? '' : ' (zadáno ručně)'}</p>
          <div className="flex flex-wrap gap-1.5">
            <a href={ebayItemUrl(status.env, status.settings.marketplaceId, listing.itemId)} target="_blank" rel="noreferrer" className={ghost}><ExternalLink className="w-3.5 h-3.5" /> Inzerát</a>
            {listing.stav === 'PUBLISHED' && (
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Stáhnout inzerát ${listing.itemId} z eBay (${envLabel})?`)) post({ action: 'withdraw' }, 'Inzerát stažen.'); }} className={ghost}>Stáhnout z eBay</button>
            )}
          </div>
        </div>
      ) : !status.ready ? (
        <div className="p-2.5 border border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-400 rounded-sm text-[11px] space-y-1">
          {status.problems.map(p => <p key={p}>{p}</p>)}
          <Link href="/settings" className="underline font-semibold">Nastavení → eBay</Link>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex gap-1.5 items-end">
            <label className="flex-1">
              <span className={label}>Cena v {status.settings.currency} (Hub kurzy nepřepočítává)</span>
              <input type="number" inputMode="decimal" min={0} step="1" value={price} onChange={e => setPrice(e.target.value)} className={input} />
            </label>
            <button type="button" disabled={busy} onClick={async () => { await load(price); setShowPreview(true); }} className={ghost}>Náhled</button>
          </div>
          {showPreview && (
            <div className="space-y-2">
              <Missing items={preview.missing} />
              <div className="border border-[var(--border-color)] rounded-sm p-2.5 space-y-2 text-xs">
                <p className="font-semibold text-[var(--text-main)] break-words">{preview.title} <span className="text-[10px] font-normal text-[var(--text-faint)]">({preview.title.length}/80)</span></p>
                <p className="text-[10.5px] text-[var(--text-muted)]">
                  {preview.price ? `${preview.price} ${preview.currency}` : 'bez ceny'} · Pre-owned · {preview.photoIds.length} fotek · SKU {preview.sku} · {Object.entries(preview.aspects).map(([k, v]) => `${k}: ${v.join(', ')}`).join(' · ')}
                </p>
                {/* Popis je složený ze zakázky a escapovaný na serveru (lib/ebay.ts). */}
                <div className="prose-sm max-h-60 overflow-y-auto text-[11px] leading-relaxed border-t border-[var(--border-color)] pt-2 [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-4" dangerouslySetInnerHTML={{ __html: preview.description }} />
              </div>
              <button
                type="button"
                disabled={busy || !preview.ready}
                onClick={() => {
                  if (!window.confirm(`Vystavit „${preview.title}" za ${preview.price} ${preview.currency} na ${envLabel}?${status.env === 'production' ? '\n\nToto je OSTRÝ inzerát viditelný kupujícím.' : ''}`)) return;
                  post({ action: 'publish', price: Number(price), confirm: true }, 'Vystaveno na eBay.');
                }}
                className={`${primary} w-full sm:w-auto`}
              >
                Schvaluji — vystavit na {envLabel}
              </button>
            </div>
          )}
        </div>
      )}
      {listing.chyba && <p className="text-[11px] text-red-600 dark:text-red-400 break-words">Poslední chyba: {listing.chyba}</p>}
      {msg && <p className={`text-[11px] ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{msg.text}</p>}
    </div>
  );
}

/** Prodejní kanály zakázky „Na prodej": Aukro (ke zkopírování) a eBay (API). */
export function SalesChannels({ orderId, orderState }: { orderId: number; orderState: string }) {
  return (
    <Card className="p-4 sm:p-5 space-y-5">
      <h2 className="text-[11px] sm:text-xs font-bold uppercase tracking-widest text-[var(--text-main)]">Prodejní kanály</h2>
      {orderState !== 'Na prodej' && <p className="text-[10.5px] text-[var(--text-faint)]">Inzeráty jdou připravit, až bude zakázka ve stavu „Na prodej“.</p>}
      <AukroSection orderId={orderId} orderState={orderState} />
      <div className="border-t border-[var(--border-color)]" />
      <EbaySection orderId={orderId} orderState={orderState} />
    </Card>
  );
}
