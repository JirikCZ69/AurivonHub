'use client';

import { use, useEffect, useState } from 'react';
import { ShieldCheck, FileText, ArrowRight, Sparkles, CheckCircle2, XCircle, Clock } from 'lucide-react';

type OfferItem = { typ: 'prace' | 'dil'; popis: string; mnozstvi: number; cena_kus: number };
type PublicOffer = {
  id: number; verze: number; stav: 'ODESLANO' | 'SCHVALENO' | 'ODMITNUTO'; expired: boolean;
  polozky: OfferItem[]; celkem: number; mena: string; termin: string | null; platnost_do: string | null;
  poznamka: string | null; rozhodnuto: string | null; duvod: string | null; hash: string; decisionToken: string | null;
};

const money = (n: number, mena: string) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena === 'EUR' ? '€' : 'Kč'}`;
const csDay = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('cs-CZ') : '');

/** Nabídka opravy: přehled položek a schválení / odmítnutí s důvodem. */
function OfferSection({ token, offer, onDecided }: { token: string; offer: PublicOffer; onDecided: () => void }) {
  const [mode, setMode] = useState<'idle' | 'approve' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [agree, setAgree] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');

  const pending = offer.stav === 'ODESLANO' && !offer.expired && !!offer.decisionToken;

  const submit = async (decision: 'approve' | 'reject') => {
    if (sending) return; // dvojklik
    setSending(true); setErr('');
    try {
      const res = await fetch(`/api/track/${token}/offer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId: offer.id, verze: offer.verze, hash: offer.hash, decisionToken: offer.decisionToken, decision, duvod: reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error || 'Odeslání se nepovedlo, zkuste to prosím znovu.'); if (res.status === 409) onDecided(); return; }
      onDecided();
    } catch {
      setErr('Nepodařilo se spojit se serverem. Zkontrolujte připojení a zkuste to znovu.');
    } finally {
      setSending(false);
    }
  };

  const badge = offer.stav === 'SCHVALENO'
    ? { cls: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/30', text: 'Schváleno' }
    : offer.stav === 'ODMITNUTO'
      ? { cls: 'text-red-400 bg-red-400/10 border-red-400/30', text: 'Odmítnuto' }
      : offer.expired
        ? { cls: 'text-zinc-400 bg-zinc-800 border-zinc-700', text: 'Platnost vypršela' }
        : { cls: 'text-amber-400 bg-amber-400/10 border-amber-400/30', text: 'Čeká na schválení' };

  return (
    <div className={`p-5 sm:p-6 rounded-2xl border space-y-4 ${pending ? 'bg-gradient-to-b from-amber-950/25 to-zinc-900/60 border-amber-500/40' : 'bg-zinc-900/50 border-zinc-800/80'}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200">Nabídka opravy</h2>
        <span className={`text-[10px] font-semibold uppercase tracking-widest px-2.5 py-1 rounded-full border ${badge.cls}`}>{badge.text}</span>
      </div>

      <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded-xl overflow-hidden">
        {offer.polozky.map((i, idx) => (
          <li key={idx} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm bg-zinc-950/40">
            <span className="min-w-0 break-words text-zinc-200">
              {i.popis}
              <span className="block text-[10px] uppercase tracking-widest text-zinc-500 mt-0.5">
                {i.typ === 'dil' ? 'Díl' : 'Práce'}{i.mnozstvi !== 1 ? ` · ${i.mnozstvi} × ${money(i.cena_kus, offer.mena)}` : ''}
              </span>
            </span>
            <span className="font-mono whitespace-nowrap text-zinc-100">{money(i.mnozstvi * i.cena_kus, offer.mena)}</span>
          </li>
        ))}
        <li className="flex items-center justify-between px-3.5 py-3 bg-zinc-900/80">
          <span className="text-xs font-bold uppercase tracking-widest text-zinc-300">Celkem</span>
          <span className="font-mono text-lg font-bold text-white">{money(offer.celkem, offer.mena)}</span>
        </li>
      </ul>

      {(offer.termin || offer.platnost_do) && (
        <div className="grid grid-cols-2 gap-3 text-xs">
          {offer.termin && (
            <div><span className="text-[10px] uppercase tracking-widest text-zinc-500 block mb-0.5">Předpokládaný termín</span><span className="text-zinc-200">{csDay(offer.termin)}</span></div>
          )}
          {offer.platnost_do && (
            <div><span className="text-[10px] uppercase tracking-widest text-zinc-500 block mb-0.5">Platnost nabídky</span><span className="text-zinc-200">do {csDay(offer.platnost_do)}</span></div>
          )}
        </div>
      )}
      {offer.poznamka && <p className="text-xs text-zinc-300 whitespace-pre-line leading-relaxed border-l-2 border-amber-500/40 pl-3">{offer.poznamka}</p>}
      <p className="text-[10px] text-zinc-500">Verze nabídky {offer.verze}</p>

      {offer.stav === 'SCHVALENO' && (
        <p className="flex items-start gap-2 text-sm text-emerald-300"><CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" /> Děkujeme, nabídku jste schválili{offer.rozhodnuto ? ` ${new Date(offer.rozhodnuto).toLocaleString('cs-CZ')}` : ''}. Pustíme se do práce.</p>
      )}
      {offer.stav === 'ODMITNUTO' && (
        <p className="flex items-start gap-2 text-sm text-red-300"><XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> Nabídku jste odmítli. Ateliér se vám ozve.{offer.duvod ? ` Důvod: „${offer.duvod}“` : ''}</p>
      )}
      {offer.stav === 'ODESLANO' && offer.expired && (
        <p className="flex items-start gap-2 text-sm text-zinc-400"><Clock className="w-4 h-4 mt-0.5 flex-shrink-0" /> Platnost nabídky vypršela. Kontaktujte prosím ateliér, připravíme novou.</p>
      )}

      {pending && mode === 'idle' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button type="button" onClick={() => { setMode('approve'); setErr(''); }} className="min-h-12 px-4 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs uppercase tracking-widest rounded-xl touch-manipulation">
            Schválit nabídku
          </button>
          <button type="button" onClick={() => { setMode('reject'); setErr(''); }} className="min-h-12 px-4 py-3 border border-zinc-700 hover:bg-zinc-800 text-zinc-200 font-semibold text-xs uppercase tracking-widest rounded-xl touch-manipulation">
            Odmítnout
          </button>
        </div>
      )}

      {pending && mode === 'approve' && (
        <div className="space-y-3">
          <label className="flex items-start gap-3 text-sm text-zinc-200 cursor-pointer">
            <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-1 w-5 h-5 accent-amber-400 flex-shrink-0" />
            <span>Souhlasím s nabídkou (verze {offer.verze}) v celkové výši <strong>{money(offer.celkem, offer.mena)}</strong> a objednávám opravu.</span>
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setMode('idle')} disabled={sending} className="min-h-12 px-4 border border-zinc-700 text-zinc-300 text-xs uppercase tracking-widest rounded-xl touch-manipulation">Zpět</button>
            <button type="button" onClick={() => submit('approve')} disabled={!agree || sending} className="min-h-12 px-4 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-zinc-950 font-bold text-xs uppercase tracking-widest rounded-xl touch-manipulation">
              {sending ? 'Odesílám…' : 'Potvrdit'}
            </button>
          </div>
        </div>
      )}

      {pending && mode === 'reject' && (
        <div className="space-y-3">
          <label className="block text-xs text-zinc-300">
            <span className="block mb-1.5">Proč nabídku odmítáte? (např. cena, termín…)</span>
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={1000} className="w-full p-3 bg-zinc-950 border border-zinc-700 rounded-xl text-base text-zinc-100 focus:outline-none focus:border-amber-400" />
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setMode('idle')} disabled={sending} className="min-h-12 px-4 border border-zinc-700 text-zinc-300 text-xs uppercase tracking-widest rounded-xl touch-manipulation">Zpět</button>
            <button type="button" onClick={() => submit('reject')} disabled={reason.trim().length < 3 || sending} className="min-h-12 px-4 bg-red-500/90 hover:bg-red-500 disabled:opacity-40 text-white font-bold text-xs uppercase tracking-widest rounded-xl touch-manipulation">
              {sending ? 'Odesílám…' : 'Odmítnout'}
            </button>
          </div>
        </div>
      )}

      {err && <p className="text-sm text-red-300" role="alert">{err}</p>}
    </div>
  );
}

function fmtTg(v: number | null | undefined, digits: number, signed: boolean, unit: string): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${signed && v > 0 ? '+' : ''}${v.toFixed(digits)}${unit}`;
}

type TrackData = {
  orderId: number; brand: string; model: string; caliber: string | null; caseMaterial: string | null; serialNumber: string | null;
  customerName: string | null; status: string; currentStep: number;
  photos: { url_cesta: string; typ: string | null; orderIndex: number }[];
  timegrapher: { rate: number | null; amplitude: number | null; beatError: number | null; position: string; positionsCount: number } | null;
  hasProtocol: boolean; protocolUrl: string | null; offer: PublicOffer | null;
};

export default function CustomerTrackPage({ params }: { params: Promise<{ token: string }> }) {
  const resolvedParams = use(params);
  const token = resolvedParams.token;

  const [data, setData] = useState<TrackData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Všechny hooky musí být volány před podmíněnými returny (jinak React #310).
  const [activePhoto, setActivePhoto] = useState<string | null>(null);

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let isMounted = true;
    fetch(`/api/track/${token}`, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error('Zakázka nebyla nalezena');
        return res.json();
      })
      .then((json) => {
        if (!isMounted) return;
        setData(json);
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message);
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, [token, reloadKey]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-[#070b14] text-white flex flex-col items-center justify-center p-6">
        <div className="w-10 h-10 border-2 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mb-4" />
        <p className="text-xs uppercase tracking-[0.25em] text-zinc-400">Načítání stavu zakázky...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="fixed inset-0 bg-[#070b14] text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 rounded-full bg-red-950/40 border border-red-800/50 flex items-center justify-center mb-4 text-red-400 font-bold">
          ✕
        </div>
        <h1 className="text-lg font-bold tracking-wider uppercase mb-2">Zakázka nenalezena</h1>
        <p className="text-xs text-zinc-400 max-w-sm">
          Zkontrolujte prosím odkaz ze zprávy nebo kontaktujte ateliér.
        </p>
      </div>
    );
  }

  const steps = [
    { num: 1, label: 'Příjem', desc: 'Evidováno v ateliéru' },
    { num: 2, label: 'Diagnostika', desc: 'Vstupní měření a audit' },
    { num: 3, label: 'Servis', desc: 'Čištění, promazání, díly' },
    { num: 4, label: 'Seřizování', desc: 'Regulace v 6 polohách' },
    { num: 5, label: 'Dokončeno', desc: 'Připraveno k předání' }
  ];

  return (
    <div className="fixed inset-0 overflow-y-auto bg-[#070b14] text-zinc-100 flex flex-col selection:bg-amber-500/30 touch-pan-y overscroll-contain">
      
      {/* Top Luxury Header */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/70 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-2xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_10px_color-mix(in_srgb,var(--color-amber-400)_60%,transparent)]" />
            <span className="text-xs font-bold tracking-[0.25em] uppercase text-zinc-200">AURIVON ATELIER</span>
          </div>
          <span className="text-[10px] uppercase tracking-widest text-zinc-400 bg-zinc-900 px-2.5 py-1 rounded border border-zinc-800">
            Zakázka #{data.orderId}
          </span>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-2xl mx-auto w-full px-6 py-8 space-y-8">
        
        {/* Watch Intro Card */}
        <div className="p-6 bg-gradient-to-b from-zinc-900/80 to-zinc-950/80 border border-zinc-800/90 rounded-2xl relative overflow-hidden shadow-2xl">
          <div className="absolute top-0 right-0 w-48 h-48 bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />
          
          <div className="text-[10px] font-semibold tracking-[0.2em] uppercase text-amber-400/90 mb-1 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Servisní záznam
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mb-1">
            {data.brand} <span className="font-light text-zinc-300">{data.model}</span>
          </h1>
          {data.customerName && (
            <p className="text-xs text-zinc-400">
              Zákazník: <strong className="text-zinc-200 font-medium">{data.customerName}</strong>
            </p>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-6 pt-6 border-t border-zinc-800/80 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Kalibr</span>
              <span className="font-mono text-zinc-200">{data.caliber || 'Neuvedeno'}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Pouzdro</span>
              <span className="text-zinc-200">{data.caseMaterial || 'Neuvedeno'}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Výrobní číslo</span>
              <span className="font-mono text-zinc-200">{data.serialNumber || 'Neuvedeno'}</span>
            </div>
          </div>
        </div>

        {data.offer && <OfferSection token={token} offer={data.offer} onDecided={() => setReloadKey(k => k + 1)} />}

        {/* Status Stepper */}
        <div className="p-6 bg-zinc-900/50 border border-zinc-800/80 rounded-2xl">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200">
              Průběh servisu
            </h2>
            <span className="text-[11px] font-semibold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1 rounded-full uppercase tracking-widest">
              {data.status}
            </span>
          </div>

          <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-zinc-800">
            {steps.map((st) => {
              const isDone = data.currentStep >= st.num;
              const isCurrent = data.currentStep === st.num;

              return (
                <div key={st.num} className="relative flex items-start gap-4">
                  <div className={`absolute -left-6 top-0.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-all ${
                    isDone 
                      ? 'bg-amber-400 text-zinc-950 shadow-[0_0_8px_color-mix(in_srgb,var(--color-amber-400)_50%,transparent)]' 
                      : 'bg-zinc-900 text-zinc-400 border border-zinc-700'
                  }`}>
                    {isDone ? '✓' : st.num}
                  </div>

                  <div className="flex-1">
                    <p className={`text-xs font-semibold uppercase tracking-wider ${isCurrent ? 'text-amber-400' : isDone ? 'text-zinc-200' : 'text-zinc-400'}`}>
                      {st.label}
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-0.5">{st.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Photos Documentation */}
        {data.photos && data.photos.length > 0 && (
          <div className="p-6 bg-zinc-900/50 border border-zinc-800/80 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200">
                Fotodokumentace
              </h2>
              <span className="text-[10px] text-zinc-400 uppercase tracking-widest">
                {data.photos.length} {data.photos.length === 1 ? 'snímek' : data.photos.length < 5 ? 'snímky' : 'snímků'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {data.photos.map((ph, idx: number) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActivePhoto(ph.url_cesta)}
                  className="group relative aspect-square rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950/70 hover:border-amber-400/50 transition-all focus:outline-none"
                >
                  <img
                    src={ph.url_cesta}
                    alt={`Fotodokumentace ${idx + 1}`}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                    <span className="text-[9px] uppercase tracking-widest text-zinc-300">Zvětšit</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Timegrapher Performance Card */}
        {data.timegrapher && (
          <div className="p-6 bg-zinc-900/50 border border-zinc-800/80 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Měření kalibru
              </h2>
              <span className="text-[10px] text-zinc-400 uppercase tracking-widest">
                Přesnost
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Odchylka</span>
                <span className="font-mono text-base font-bold text-emerald-400">{fmtTg(data.timegrapher.rate, 1, true, ' s/d')}</span>
              </div>
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Amplituda</span>
                <span className="font-mono text-base font-bold text-zinc-100">{fmtTg(data.timegrapher.amplitude, 0, false, '°')}</span>
              </div>
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Kulhavost</span>
                <span className="font-mono text-base font-bold text-zinc-100">{fmtTg(data.timegrapher.beatError, 2, false, ' ms')}</span>
              </div>
            </div>
            <p className="text-[10px] text-zinc-400 text-center">
              Výstupní měření po seřízení · poloha {data.timegrapher.position}
              {data.timegrapher.positionsCount > 1 ? ` (celkem ${data.timegrapher.positionsCount} polohy v protokolu)` : ''}.
            </p>
          </div>
        )}

        {/* Service Protocol Download Banner */}
        {data.hasProtocol && data.protocolUrl && (
          <div className="p-6 bg-gradient-to-r from-amber-950/30 to-zinc-900/60 border border-amber-500/30 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center sm:text-left">
              <p className="text-xs font-bold uppercase tracking-widest text-amber-300 flex items-center justify-center sm:justify-start gap-1.5">
                <FileText className="w-4 h-4" /> Servisní protokol
              </p>
              <p className="text-[11px] text-zinc-400">
                Výstupní protokol parametrů a provedených úkonů.
              </p>
            </div>
            
            <a
              href={data.protocolUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full sm:w-auto px-5 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs uppercase tracking-widest rounded-xl transition-colors shadow-[0_0_20px_color-mix(in_srgb,var(--color-amber-400)_30%,transparent)] text-center flex items-center justify-center gap-2 whitespace-nowrap"
            >
              Zobrazit protokol <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

      </main>

      {/* Lightbox Modal */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4 backdrop-blur-sm"
          onClick={() => setActivePhoto(null)}
        >
          <button
            type="button"
            onClick={() => setActivePhoto(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-zinc-900/80 border border-zinc-700 text-zinc-300 flex items-center justify-center hover:bg-zinc-800 transition-colors"
          >
            ✕
          </button>
          <img
            src={activePhoto}
            alt="Zvětšená fotografie"
            className="max-h-[85vh] max-w-[90vw] object-contain rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-zinc-900 py-6 text-center text-[10px] uppercase tracking-[0.2em] text-zinc-400">
        Aurivon Atelier • Haute Horlogerie
      </footer>

    </div>
  );
}
