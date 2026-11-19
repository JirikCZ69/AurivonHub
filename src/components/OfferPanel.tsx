'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardCopy, FilePlus2, History, Plus, Send, Trash2, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';

type Item = { typ: 'prace' | 'dil'; popis: string; mnozstvi: number; cena_kus: number };
type Offer = {
  id: number; verze: number; stav: string; polozky_json: string; cena_celkem: number; mena: string;
  termin: string | null; platnost_do: string | null; poznamka: string | null; obsah_hash: string | null;
  odeslano_kdy: string | null; rozhodnuto_kdy: string | null; duvod_odmitnuti: string | null;
  doklad_ip: string | null; doklad_ua: string | null; vytvoreno: string;
};
type PartHint = { nazev: string; mnozstvi: number; cena: number };

const LABEL: Record<string, string> = {
  KONCEPT: 'Koncept', ODESLANO: 'Čeká na zákazníka', SCHVALENO: 'Schváleno', ODMITNUTO: 'Odmítnuto',
  NAHRAZENO: 'Nahrazeno', ZRUSENO: 'Staženo',
};
const TONE: Record<string, string> = {
  KONCEPT: 'text-[var(--text-muted)] border-[var(--border-strong)]',
  ODESLANO: 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10',
  SCHVALENO: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10',
  ODMITNUTO: 'text-red-600 dark:text-red-400 border-red-500/40 bg-red-500/10',
  NAHRAZENO: 'text-[var(--text-faint)] border-[var(--border-color)]',
  ZRUSENO: 'text-[var(--text-faint)] border-[var(--border-color)]',
};

const day = (d: string | null) => (d ? d.slice(0, 10) : '');
const fmtDay = (d: string | null) => (d ? new Date(d).toLocaleDateString('cs-CZ') : '');
const fmtTime = (d: string | null) => (d ? new Date(d).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const money = (n: number, mena: string) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena === 'EUR' ? '€' : 'Kč'}`;
const parse = (json: string): Item[] => { try { return JSON.parse(json) as Item[]; } catch { return []; } };
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const emptyItem = (): Item => ({ typ: 'prace', popis: '', mnozstvi: 1, cena_kus: 0 });

const input = 'w-full px-2 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm';
const btn = 'h-8 px-2.5 text-[10px] font-semibold tracking-[0.1em] uppercase rounded-sm flex items-center justify-center gap-1.5 disabled:opacity-50 touch-manipulation border transition-colors';

/**
 * Cenová nabídka zákazníkovi: koncept → odeslání (zmrazení) → schválení / odmítnutí na /track.
 * Odeslanou verzi nejde měnit; „Upravit" založí novou verzi, kterou zákazník schvaluje znovu.
 */
export function OfferPanel({ orderId, parts }: { orderId: number; parts: PartHint[] }) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [trackPath, setTrackPath] = useState<string | null>(null);
  const [publicBase, setPublicBase] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [copied, setCopied] = useState(false);

  // Editor konceptu
  const [items, setItems] = useState<Item[]>([emptyItem()]);
  const [termin, setTermin] = useState('');
  const [platnost, setPlatnost] = useState(plusDays(14));
  const [poznamka, setPoznamka] = useState('');
  const [editing, setEditing] = useState(false);

  const draft = offers.find(o => o.stav === 'KONCEPT') || null;
  const current = offers.find(o => ['ODESLANO', 'SCHVALENO', 'ODMITNUTO'].includes(o.stav)) || null;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/orders/${orderId}/offer`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Nabídky se nepodařilo načíst');
      setOffers(data.offers);
      setTrackPath(data.trackPath);
      setPublicBase(data.publicBase);
      const d = (data.offers as Offer[]).find(o => o.stav === 'KONCEPT');
      if (d) {
        setItems(parse(d.polozky_json).length ? parse(d.polozky_json) : [emptyItem()]);
        setTermin(day(d.termin)); setPlatnost(day(d.platnost_do)); setPoznamka(d.poznamka || '');
        setEditing(true);
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' });
    } finally {
      setLoaded(true);
    }
  }, [orderId]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    const onFocus = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onFocus); };
  }, [load]);

  const call = async (body: Record<string, unknown>, okText: string) => {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/offer`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Akce se nepovedla');
      setMsg({ ok: true, text: okText });
      return data;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const draftBody = () => ({ polozky: items.filter(i => i.popis.trim()), termin, platnost_do: platnost, poznamka });
  const total = items.reduce((s, i) => s + (Number(i.mnozstvi) || 0) * (Number(i.cena_kus) || 0), 0);

  const saveDraft = async () => { if (await call({ action: 'save', ...draftBody() }, 'Koncept uložen.')) await load(); };
  const sendDraft = async () => {
    if (!window.confirm(`Odeslat nabídku na ${money(total, 'CZK')}? Po odeslání ji už nepůjde změnit — jen vydat novou verzi.`)) return;
    const saved = await call({ action: 'save', ...draftBody() }, 'Koncept uložen.');
    if (!saved?.offer) return;
    if (await call({ action: 'send', offerId: saved.offer.id }, 'Nabídka je připravená pro zákazníka. Zkopírujte mu odkaz.')) {
      setEditing(false);
      await load();
    }
  };
  const discard = async (o: Offer) => {
    const q = o.stav === 'KONCEPT' ? 'Smazat koncept nabídky?' : 'Stáhnout čekající nabídku? Zákazník ji pak nebude moct schválit (zůstane v historii).';
    if (!window.confirm(q)) return;
    if (await call({ action: 'discard', offerId: o.id }, o.stav === 'KONCEPT' ? 'Koncept smazán.' : 'Nabídka stažena.')) {
      if (o.stav === 'KONCEPT') { setItems([emptyItem()]); setTermin(''); setPlatnost(plusDays(14)); setPoznamka(''); setEditing(false); }
      await load();
    }
  };
  const newVersion = async (o: Offer) => {
    const d = await call({ action: 'copy', offerId: o.id }, `Nová verze v${(offers[0]?.verze ?? 0) + 1} — upravte a odešlete.`);
    if (d) await load();
  };
  const startNew = () => { setItems([emptyItem()]); setTermin(''); setPlatnost(plusDays(14)); setPoznamka(''); setEditing(true); };

  const addParts = () => {
    const extra = parts.filter(p => !items.some(i => i.popis === p.nazev)).map<Item>(p => ({ typ: 'dil', popis: p.nazev, mnozstvi: p.mnozstvi, cena_kus: p.cena }));
    setItems(prev => [...prev.filter(i => i.popis.trim()), ...extra, ...(extra.length ? [] : [emptyItem()])]);
  };

  const link = trackPath ? `${publicBase || (typeof window !== 'undefined' ? window.location.origin : '')}${trackPath}` : '';
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Starší Safari / HTTP bez schránky: zobrazit k ručnímu zkopírování.
      window.prompt('Zkopírujte odkaz pro zákazníka:', link);
    }
    setCopied(true); setTimeout(() => setCopied(false), 2500);
  };

  const setItem = (idx: number, patch: Partial<Item>) => setItems(prev => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  if (!loaded) return null;

  return (
    <Card className="p-4 sm:p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-[10px] uppercase tracking-[0.2em] font-semibold text-[var(--text-muted)]">Nabídka pro zákazníka</h3>
        {current && (
          <span className={`text-[9.5px] font-semibold uppercase tracking-wider px-2 py-0.5 border rounded-sm ${TONE[current.stav]}`}>
            v{current.verze} · {LABEL[current.stav]}
          </span>
        )}
      </div>

      {/* Aktuální odeslaná / rozhodnutá verze */}
      {current && (
        <div className="space-y-2 text-xs">
          <ul className="divide-y divide-[var(--border-color)] border border-[var(--border-color)] rounded-sm">
            {parse(current.polozky_json).map((i, idx) => (
              <li key={idx} className="flex items-start justify-between gap-3 px-2.5 py-1.5">
                <span className="min-w-0 break-words text-[var(--text-main)]">
                  <span className="text-[9px] uppercase tracking-wider text-[var(--text-faint)] mr-1.5">{i.typ === 'dil' ? 'Díl' : 'Práce'}</span>
                  {i.popis}{i.mnozstvi !== 1 ? ` (${i.mnozstvi}×)` : ''}
                </span>
                <span className="font-mono whitespace-nowrap text-[var(--text-main)]">{money(i.mnozstvi * i.cena_kus, current.mena)}</span>
              </li>
            ))}
            <li className="flex justify-between px-2.5 py-1.5 font-semibold">
              <span>Celkem</span><span className="font-mono">{money(current.cena_celkem, current.mena)}</span>
            </li>
          </ul>
          <p className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
            {current.termin && <>Termín {fmtDay(current.termin)} · </>}
            {current.platnost_do && <>platnost do {fmtDay(current.platnost_do)} · </>}
            odesláno {fmtTime(current.odeslano_kdy)}
            {current.rozhodnuto_kdy && <> · {current.stav === 'SCHVALENO' ? 'schváleno' : 'odmítnuto'} {fmtTime(current.rozhodnuto_kdy)}</>}
          </p>
          {current.stav === 'ODMITNUTO' && current.duvod_odmitnuti && (
            <p className="text-[11px] p-2 border border-red-500/30 bg-red-500/5 text-red-600 dark:text-red-400 rounded-sm break-words">
              Důvod zákazníka: {current.duvod_odmitnuti}
            </p>
          )}
          {current.rozhodnuto_kdy && (
            <p className="text-[9.5px] text-[var(--text-faint)] font-mono break-all">
              Doklad: IP {current.doklad_ip} · {current.doklad_ua?.slice(0, 80)} · obsah {current.obsah_hash?.slice(0, 12)}…
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {current.stav === 'ODESLANO' && (
              <button type="button" onClick={copyLink} disabled={!link} className={`${btn} flex-1 sm:flex-none bg-blue-600 hover:bg-blue-500 text-white border-blue-600`}>
                {copied ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                {copied ? 'Zkopírováno' : 'Zkopírovat odkaz'}
              </button>
            )}
            {!draft && (
              <button type="button" onClick={() => newVersion(current)} disabled={busy} className={`${btn} flex-1 sm:flex-none bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`}>
                <FilePlus2 className="w-3.5 h-3.5" /> Upravit (nová verze)
              </button>
            )}
            {current.stav === 'ODESLANO' && (
              <button type="button" onClick={() => discard(current)} disabled={busy} className={`${btn} flex-1 sm:flex-none bg-[var(--bg-card)] hover:bg-red-500/10 border-[var(--border-color)] text-red-600 dark:text-red-400`}>
                <X className="w-3.5 h-3.5" /> Stáhnout
              </button>
            )}
          </div>
          {current.stav === 'ODESLANO' && link && !publicBase && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400">Odkaz vede na adresu Hubu v síti — zákazník mimo ni ho neotevře, dokud není nastavená veřejná adresa.</p>
          )}
        </div>
      )}

      {/* Editor konceptu */}
      {editing ? (
        <div className="space-y-2.5 pt-1">
          {current && <p className="text-[10px] uppercase tracking-wider text-[var(--text-faint)]">Koncept nové verze — zákazník ho uvidí až po odeslání</p>}
          <div className="space-y-2">
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-[72px_1fr_28px] sm:grid-cols-[78px_1fr_56px_96px_28px] gap-1.5 items-center">
                <select value={it.typ} onChange={e => setItem(idx, { typ: e.target.value as Item['typ'] })} className={input} aria-label="Typ položky">
                  <option value="prace">Práce</option>
                  <option value="dil">Díl</option>
                </select>
                <input value={it.popis} onChange={e => setItem(idx, { popis: e.target.value })} placeholder="Popis (např. Kompletní servis strojku)" className={input} maxLength={200} />
                <button type="button" onClick={() => setItems(prev => prev.length > 1 ? prev.filter((_, i) => i !== idx) : [emptyItem()])} className="h-8 w-7 flex items-center justify-center text-[var(--text-faint)] hover:text-red-500 sm:order-last" title="Odebrat položku">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
                <input type="number" inputMode="decimal" min={0} step="1" value={it.mnozstvi} onChange={e => setItem(idx, { mnozstvi: Number(e.target.value) })} className={`${input} col-start-1 sm:col-start-auto`} aria-label="Množství" title="Množství" />
                <div className="relative col-span-2 sm:col-span-1">
                  <input type="number" inputMode="decimal" min={0} step="10" value={it.cena_kus} onChange={e => setItem(idx, { cena_kus: Number(e.target.value) })} className={`${input} pr-7 text-right`} aria-label="Cena za kus" />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[var(--text-faint)]">Kč</span>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setItems(prev => [...prev, emptyItem()])} className={`${btn} bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`}>
              <Plus className="w-3.5 h-3.5" /> Položka
            </button>
            {parts.length > 0 && (
              <button type="button" onClick={addParts} className={`${btn} bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`}>
                <Plus className="w-3.5 h-3.5" /> Díly ze zakázky
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1">Termín dokončení</span>
              <input type="date" value={termin} onChange={e => setTermin(e.target.value)} className={input} />
            </label>
            <label className="block">
              <span className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1">Platnost do</span>
              <input type="date" value={platnost} onChange={e => setPlatnost(e.target.value)} className={input} />
            </label>
          </div>
          <textarea value={poznamka} onChange={e => setPoznamka(e.target.value)} rows={2} maxLength={1500} placeholder="Poznámka pro zákazníka (volitelné)" className={`${input} resize-none`} />
          <div className="flex items-center justify-between text-xs font-semibold border-t border-[var(--border-color)] pt-2">
            <span className="uppercase tracking-wider text-[10px] text-[var(--text-muted)]">Celkem</span>
            <span className="font-mono">{money(total, 'CZK')}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={sendDraft} disabled={busy || total <= 0} className={`${btn} flex-1 sm:flex-none bg-blue-600 hover:bg-blue-500 text-white border-blue-600`}>
              <Send className="w-3.5 h-3.5" /> Odeslat zákazníkovi
            </button>
            <button type="button" onClick={saveDraft} disabled={busy} className={`${btn} flex-1 sm:flex-none bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`}>
              Uložit koncept
            </button>
            {draft ? (
              <button type="button" onClick={() => discard(draft)} disabled={busy} className={`${btn} bg-[var(--bg-card)] hover:bg-red-500/10 border-[var(--border-color)] text-red-600 dark:text-red-400`}>
                <Trash2 className="w-3.5 h-3.5" /> Smazat
              </button>
            ) : (
              <button type="button" onClick={() => setEditing(false)} disabled={busy} className={`${btn} bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-color)] text-[var(--text-muted)]`}>
                Zrušit
              </button>
            )}
          </div>
        </div>
      ) : !current ? (
        <button type="button" onClick={startNew} className={`${btn} w-full bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-dashed border-[var(--border-strong)] text-[var(--text-muted)]`}>
          <Plus className="w-3.5 h-3.5" /> Vytvořit nabídku
        </button>
      ) : null}

      {msg && <p className={`text-[11px] font-medium ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{msg.text}</p>}

      {/* Historie verzí */}
      {offers.filter(o => o.stav !== 'KONCEPT').length > 1 && (
        <div>
          <button type="button" onClick={() => setShowHistory(v => !v)} className="text-[10px] uppercase tracking-wider text-[var(--text-faint)] hover:text-[var(--text-main)] flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" /> Historie verzí ({offers.filter(o => o.stav !== 'KONCEPT').length})
          </button>
          {showHistory && (
            <ul className="mt-2 space-y-1 text-[10.5px]">
              {offers.filter(o => o.stav !== 'KONCEPT').map(o => (
                <li key={o.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 border border-[var(--border-color)] rounded-sm">
                  <span className="font-mono font-semibold">v{o.verze}</span>
                  <span className={`px-1.5 border rounded-sm text-[9px] uppercase tracking-wider ${TONE[o.stav]}`}>{LABEL[o.stav] || o.stav}</span>
                  <span className="font-mono">{money(o.cena_celkem, o.mena)}</span>
                  <span className="text-[var(--text-faint)]">odesláno {fmtTime(o.odeslano_kdy)}{o.rozhodnuto_kdy ? ` · rozhodnuto ${fmtTime(o.rozhodnuto_kdy)}` : ''}</span>
                  {o.duvod_odmitnuti && <span className="w-full text-red-600 dark:text-red-400 break-words">„{o.duvod_odmitnuti}“</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
