'use client';

/**
 * Veřejná stránka pro zákazníka (/track/…): kde jsou jeho hodinky, nabídka opravy ke schválení,
 * fotky a po dokončení servisní záznam. Stejný teplý „papírový" styl jako servisní záznam;
 * navrženo hlavně pro telefon na výšku (běžný zákazník), na větší obrazovce se jen rozšíří.
 */
import { useDialog } from '@/components/ui/useDialog';
import { use, useEffect, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Clock, XCircle, X } from 'lucide-react';

type OfferItem = { typ: 'prace' | 'dil'; popis: string; mnozstvi: number; cena_kus: number };
type PublicOffer = {
  id: number; verze: number; stav: 'ODESLANO' | 'SCHVALENO' | 'ODMITNUTO'; expired: boolean;
  polozky: OfferItem[]; celkem: number; mena: string; termin: string | null; platnost_do: string | null;
  poznamka: string | null; rozhodnuto: string | null; duvod: string | null; hash: string; decisionToken: string | null;
};
type TrackData = {
  orderId: number; brand: string; model: string; caliber: string | null;
  customerName: string | null; greeting?: string | null; status: string; currentStep: number;
  receivedAt: string | null; completedAt: string | null; deadline: string | null;
  photos: { url_cesta: string; typ: string | null; orderIndex: number }[];
  timegrapher: { rate: number | null; amplitude: number | null; beatError: number | null; positionsCount: number } | null;
  hasProtocol: boolean; protocolUrl: string | null; offer: PublicOffer | null;
};

const C = {
  bg: 'bg-[#f1e9dc]', card: 'bg-[#fffdf8] border border-[#ece3d3] rounded-[22px] shadow-[0_18px_40px_-28px_rgba(70,45,10,0.45)]',
  ink: 'text-[#2a251e]', muted: 'text-[#6b6254]', gold: 'text-[#85611f]', serif: { fontFamily: 'Fraunces, Georgia, "Times New Roman", serif' },
};

const money = (n: number, mena: string) => `${n.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} ${mena === 'EUR' ? '€' : 'Kč'}`;
const csDay = (d: string | null) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const sec = (n: number) => `${n} ${n === 1 ? 'sekundu' : n >= 2 && n <= 4 ? 'sekundy' : 'sekund'}`;

const STEPS = [
  { label: 'Přijali jsme je', desc: 'Hodinky jsou u nás v bezpečí.', now: 'Hodinky jsou u nás v bezpečí' },
  { label: 'Prohlídka a měření', desc: 'Zjišťujeme, co potřebují.', now: 'Právě je prohlížíme a měříme' },
  { label: 'Oprava', desc: 'Čištění, mazání, případně nové díly.', now: 'Pracujeme na nich' },
  { label: 'Seřízení', desc: 'Ladíme přesnost chodu.', now: 'Ladíme přesnost chodu' },
  { label: 'Připravené', desc: 'Můžete si je vyzvednout.', now: 'Hotovo — můžete si je vyzvednout' },
];

/** Kreslený ciferník, když chybí fotka (jen dekorace). */
function Dial() {
  return (
    <svg viewBox="0 0 200 200" className="w-full h-full" aria-hidden>
      <circle cx="100" cy="100" r="92" fill="#fbf6ec" stroke="#d9c7a3" strokeWidth="6" />
      {Array.from({ length: 60 }, (_, i) => {
        const a = (i * 6 * Math.PI) / 180, big = i % 5 === 0, r1 = big ? 70 : 75;
        return <line key={i} x1={100 + r1 * Math.sin(a)} y1={100 - r1 * Math.cos(a)} x2={100 + 80 * Math.sin(a)} y2={100 - 80 * Math.cos(a)} stroke={big ? '#a8803f' : '#cbb994'} strokeWidth={big ? 2.6 : 1} strokeLinecap="round" />;
      })}
      <line x1="100" y1="100" x2="62" y2="78" stroke="#23201b" strokeWidth="5" strokeLinecap="round" />
      <line x1="100" y1="100" x2="148" y2="68" stroke="#23201b" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="100" cy="100" r="5" fill="#a8803f" />
    </svg>
  );
}

/** Nabídka opravy: položky a schválení / odmítnutí s důvodem. */
function OfferSection({ token, offer, onDecided }: { token: string; offer: PublicOffer; onDecided: () => void }) {
  const [mode, setMode] = useState<'idle' | 'approve' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [agree, setAgree] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const pending = offer.stav === 'ODESLANO' && !offer.expired && !!offer.decisionToken;

  const submit = async (decision: 'approve' | 'reject') => {
    if (sending) return;
    setSending(true); setErr('');
    try {
      const res = await fetch(`/api/track/${token}/offer`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId: offer.id, verze: offer.verze, hash: offer.hash, decisionToken: offer.decisionToken, decision, duvod: reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error || 'Odeslání se nepovedlo, zkuste to prosím znovu.'); if (res.status === 409) onDecided(); return; }
      onDecided();
    } catch {
      setErr('Nepodařilo se spojit se serverem. Zkontrolujte připojení a zkuste to znovu.');
    } finally { setSending(false); }
  };

  const badge = offer.stav === 'SCHVALENO' ? { cls: 'bg-[#e7f1e9] text-[#33674a]', text: 'Schváleno' }
    : offer.stav === 'ODMITNUTO' ? { cls: 'bg-[#f6e3dd] text-[#97452e]', text: 'Odmítnuto' }
    : offer.expired ? { cls: 'bg-[#efe9df] text-[#6b6254]', text: 'Platnost vypršela' }
    : { cls: 'bg-[#f6ecda] text-[#85611f]', text: 'Čeká na vás' };

  return (
    <section className={`${C.card} p-4 sm:p-5 space-y-3.5 ${pending ? 'ring-2 ring-[#d8b878]' : ''}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className={`text-lg sm:text-xl font-semibold ${C.ink}`} style={C.serif}>Nabídka opravy</h2>
        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-[999px] ${badge.cls}`}>{badge.text}</span>
      </div>
      {pending && <p className={`text-xs sm:text-sm ${C.muted}`}>Podívejte se, co navrhujeme udělat a kolik to bude stát. Pustíme se do toho, až to schválíte.</p>}

      <ul className="divide-y divide-[#f1ebe0] rounded-[14px] border border-[#ece3d3] overflow-hidden">
        {offer.polozky.map((i, idx) => (
          <li key={idx} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm bg-white">
            <span className={`min-w-0 break-words ${C.ink}`}>
              {i.popis}
              <span className={`block text-xs ${C.muted} mt-0.5`}>{i.typ === 'dil' ? 'díl' : 'práce'}{i.mnozstvi !== 1 ? ` · ${i.mnozstvi} × ${money(i.cena_kus, offer.mena)}` : ''}</span>
            </span>
            <span className={`whitespace-nowrap tabular-nums ${C.ink}`}>{money(i.mnozstvi * i.cena_kus, offer.mena)}</span>
          </li>
        ))}
        <li className="flex items-center justify-between px-3.5 py-3 bg-[#fbf6ec]">
          <span className={`text-sm font-semibold ${C.ink}`}>Celkem</span>
          <span className={`text-lg sm:text-xl font-semibold tabular-nums ${C.ink}`} style={C.serif}>{money(offer.celkem, offer.mena)}</span>
        </li>
      </ul>

      {(offer.termin || offer.platnost_do) && (
        <div className="grid grid-cols-2 gap-2.5 text-xs sm:text-sm">
          {offer.termin && <div><span className={`block text-[11px] sm:text-xs ${C.muted}`}>Hotovo zhruba</span><span className={C.ink}>{csDay(offer.termin)}</span></div>}
          {offer.platnost_do && <div><span className={`block text-[11px] sm:text-xs ${C.muted}`}>Nabídka platí</span><span className={C.ink}>do {csDay(offer.platnost_do)}</span></div>}
        </div>
      )}
      {offer.poznamka && <p className={`text-xs sm:text-sm whitespace-pre-line leading-relaxed border-l-[3px] border-[#e2cfa6] pl-3 ${C.ink}`}>{offer.poznamka}</p>}

      {offer.stav === 'SCHVALENO' && (
        <p className="flex items-start gap-2 text-sm text-[#33674a]"><CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" /> Děkujeme, nabídku jste schválili{offer.rozhodnuto ? ` ${new Date(offer.rozhodnuto).toLocaleString('cs-CZ')}` : ''}. Pustíme se do práce.</p>
      )}
      {offer.stav === 'ODMITNUTO' && (
        <p className="flex items-start gap-2 text-sm text-[#97452e]"><XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> Nabídku jste odmítli. Ozveme se vám.{offer.duvod ? ` Důvod: „${offer.duvod}“` : ''}</p>
      )}
      {offer.stav === 'ODESLANO' && offer.expired && (
        <p className={`flex items-start gap-2 text-sm ${C.muted}`}><Clock className="w-4 h-4 mt-0.5 flex-shrink-0" /> Platnost nabídky vypršela. Ozvěte se nám, připravíme novou.</p>
      )}

      {pending && mode === 'idle' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button type="button" onClick={() => { setMode('approve'); setErr(''); }} className="min-h-12 px-4 py-3 bg-[#2a251e] hover:bg-[#3b342a] text-white font-semibold text-sm rounded-[16px] touch-manipulation">Schválit nabídku</button>
          <button type="button" onClick={() => { setMode('reject'); setErr(''); }} className={`min-h-12 px-4 py-3 border border-[#d9cdb8] hover:bg-[#f6efe2] ${C.ink} font-medium text-sm rounded-[16px] touch-manipulation`}>Odmítnout</button>
        </div>
      )}
      {pending && mode === 'approve' && (
        <div className="space-y-3">
          <label className={`flex items-start gap-3 text-[15px] ${C.ink} cursor-pointer`}>
            <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-1 w-5 h-5 accent-[#a8803f] flex-shrink-0" />
            <span>Souhlasím s nabídkou (verze {offer.verze}) v celkové výši <strong>{money(offer.celkem, offer.mena)}</strong> a objednávám opravu.</span>
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setMode('idle')} disabled={sending} className={`min-h-12 px-4 border border-[#d9cdb8] ${C.ink} text-sm rounded-[16px] touch-manipulation`}>Zpět</button>
            <button type="button" onClick={() => submit('approve')} disabled={!agree || sending} className="min-h-12 px-4 bg-[#2a251e] disabled:opacity-40 text-white font-semibold text-sm rounded-[16px] touch-manipulation">{sending ? 'Odesílám…' : 'Potvrdit'}</button>
          </div>
        </div>
      )}
      {pending && mode === 'reject' && (
        <div className="space-y-3">
          <label className={`block text-sm ${C.ink}`}>
            <span className="block mb-1.5">Proč nabídku odmítáte? (např. cena, termín…)</span>
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={1000} className={`w-full p-3 bg-white border border-[#d9cdb8] rounded-[16px] text-base ${C.ink} focus:outline-none focus:border-[#a8803f]`} />
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={() => setMode('idle')} disabled={sending} className={`min-h-12 px-4 border border-[#d9cdb8] ${C.ink} text-sm rounded-[16px] touch-manipulation`}>Zpět</button>
            <button type="button" onClick={() => submit('reject')} disabled={reason.trim().length < 3 || sending} className="min-h-12 px-4 bg-[#97452e] disabled:opacity-40 text-white font-semibold text-sm rounded-[16px] touch-manipulation">{sending ? 'Odesílám…' : 'Odmítnout'}</button>
          </div>
        </div>
      )}
      <p className={`text-xs ${C.muted}`}>Verze nabídky {offer.verze}</p>
      {err && <p className="text-sm text-[#97452e]" role="alert">{err}</p>}
    </section>
  );
}

export default function CustomerTrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<TrackData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activePhoto, setActivePhoto] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const photoDialog = useDialog(activePhoto !== null, () => setActivePhoto(null));

  const step = Math.min(5, Math.max(1, data?.currentStep || 1));
  const done = Boolean(data && step >= 5);

  useEffect(() => {
    try {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.backgroundColor = '#f1e9dc';
      if (document.body) {
        document.body.style.backgroundColor = '#f1e9dc';
      }
    } catch { /* vzhled stránky není nutný */ }
  }, []);

  useEffect(() => {
    let alive = true;
    document.title = 'Aurivon Tracking';
    fetch(`/api/track/${token}`, { cache: 'no-store' })
      .then(res => { if (!res.ok) throw new Error(res.status === 404 ? 'not-found' : 'unavailable'); return res.json(); })
      .then(json => { 
        if (alive) { 
          setData(json); 
          setLoading(false);
          if (json?.brand || json?.model) {
            const watchName = json.model && json.model.toLowerCase().startsWith((json.brand || '').toLowerCase()) 
              ? json.model 
              : `${json.brand} ${json.model}`.trim();
            document.title = `Aurivon Tracking — ${watchName}`;
          }
        } 
      })
      .catch(err => { if (alive) { setError(err.message); setLoading(false); } });
    return () => { alive = false; };
  }, [token, reloadKey]);

  const shell = (children: React.ReactNode) => (
    <div className="w-full min-h-screen min-h-[100dvh] bg-[#f1e9dc] text-[#2a251e] flex flex-col justify-between relative" 
      style={{ backgroundImage: 'radial-gradient(circle at 10% 0%, #f8f2e6 0, transparent 45%), radial-gradient(circle at 100% 100%, #e6d9c2 0, transparent 50%)', backgroundColor: '#f1e9dc', fontFamily: 'Inter, "Segoe UI", Helvetica, Arial, sans-serif' }}>
      <title>Aurivon Tracking</title>
      <link rel="icon" type="image/png" href="/icon.png" />
      <link rel="shortcut icon" href="/favicon.ico" />
      <link rel="apple-touch-icon" href="/apple-icon.png" />
      {/* Písma jen pro tuto veřejnou stránku (stejná jako na webu a v servisním záznamu). */}
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@300&family=Fraunces:opsz,wght@9..144,400;9..144,600&display=swap" precedence="default" />
      {children}
    </div>
  );

  if (loading) {
    return shell(<div className="min-h-full flex flex-col items-center justify-center p-6 flex-1">
        <div className="w-10 h-10 border-2 border-[#e2cfa6] border-t-[#a8803f] rounded-[999px] animate-spin mb-4" />
        <p className={`text-sm ${C.muted}`}>Načítám, jak jsou na tom vaše hodinky…</p>
      </div>);
  }
  if (error || !data) {
    return shell(<div className="min-h-full flex flex-col items-center justify-center p-6 text-center flex-1">
        <div className="w-16 h-16 mb-5 opacity-70"><Dial /></div>
        {error === 'not-found' ? (
          <>
            <h1 className="tracking-normal text-2xl font-semibold mb-2" style={C.serif}>Zakázku jsme nenašli</h1>
            <p className={`text-sm ${C.muted} max-w-xs`}>Zkontrolujte prosím odkaz ze zprávy, nebo se nám ozvěte.</p>
          </>
        ) : (
          <>
            <h1 className="tracking-normal text-2xl font-semibold mb-2" style={C.serif}>Teď se nedaří načíst stav</h1>
            <p className={`text-sm ${C.muted} max-w-xs`} role="alert">Zakázka je v pořádku, jen se k ní teď nemůžeme připojit. Zkuste to prosím za chvíli.</p>
            <button type="button" onClick={() => { setError(''); setLoading(true); setReloadKey(k => k + 1); }} className={`mt-5 min-h-12 px-5 border border-[#d9cdb8] ${C.ink} text-sm font-medium rounded-[16px]`}>Zkusit znovu</button>
          </>
        )}
      </div>);
  }

  const title = data.model && data.model.toLowerCase().startsWith((data.brand || '').toLowerCase()) ? data.model : `${data.brand} ${data.model}`.trim();
  const hero = data.photos.find(p => p.typ === 'titulni') || data.photos.find(p => p.typ === 'cifernik') || data.photos[0];
  // Oslovení v 5. pádě připravuje server (AI); starší odpověď bez něj → křestní jméno.
  const firstName = data.greeting !== undefined ? data.greeting : data.customerName?.trim().split(/\s+/)[0];
  const tg = data.timegrapher;
  const r = tg?.rate ?? null;

  return shell(
    <>
      <header className="sticky top-0 z-30 bg-[#fffdf8]/90 backdrop-blur border-b border-[#ece3d3] flex-shrink-0">
        <div className="max-w-xl mx-auto px-4 h-11 sm:h-12 flex items-center justify-center">
          <span 
            className="text-base sm:text-lg font-light uppercase tracking-[0.32em] text-[#2a251e]" 
            style={{ fontFamily: "'Cormorant Garamond', Georgia, serif" }}
          >
            Auri<em style={{ fontStyle: 'normal', color: '#85611f' }}>v</em>on
          </span>
        </div>
      </header>

      <main className="w-full max-w-lg mx-auto px-4 sm:px-6 py-2.5 sm:py-5 flex-1 flex flex-col justify-center gap-2.5 sm:gap-4">
        {/* ÚVOD */}
        <section className={`${C.card} p-3.5 sm:p-5 text-center`}>
          <div className="mx-auto w-14 h-14 sm:w-18 sm:h-18 rounded-[999px] overflow-hidden bg-[#f6ecda] shadow-[0_0_0_3px_#fff,0_0_0_4px_#ece3d3,0_8px_18px_-8px_rgba(70,45,10,0.4)]">
            {hero ? <button type="button" onClick={() => setActivePhoto(hero.url_cesta)} aria-label="Zvětšit fotku hodinek" className="w-full h-full"><img src={hero.url_cesta} alt="" className="w-full h-full object-cover" /></button> : <Dial />}
          </div>
          <p className="mt-1.5 text-xs sm:text-[13px] text-[#6b6254]">{firstName ? `Dobrý den, ${firstName}` : 'Dobrý den'}, tady uvidíte, jak jsou na tom Vaše</p>
          <h1 className="tracking-normal text-xl sm:text-2xl leading-snug font-semibold mt-0.5" style={C.serif}>{title}</h1>
          <div className={`mt-1.5 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-[999px] text-xs font-semibold ${done ? 'bg-[#e7f1e9] text-[#33674a]' : 'bg-[#f6ecda] text-[#85611f]'}`}>
            {done ? <Check className="w-3.5 h-3.5" /> : <span className="w-1.5 h-1.5 rounded-[999px] bg-[#a8803f] animate-pulse" />}
            {STEPS[step - 1].now}
          </div>
          <div className="mt-1.5 flex flex-wrap justify-center items-center gap-x-3.5 gap-y-0.5 text-xs text-[#6b6254]">
            <span>Zakázka č. <b className={`font-mono font-semibold ${C.ink}`}>{data.orderId}</b></span>
            {data.receivedAt && <span>• Přijato: <b className={`font-semibold ${C.ink}`}>{csDay(data.receivedAt)}</b></span>}
            {!done && data.deadline && <span>• Termín: <b className={`font-semibold ${C.ink}`}>{csDay(data.deadline)}</b></span>}
            {done && data.completedAt && <span>• Dokončeno: <b className={`font-semibold ${C.ink}`}>{csDay(data.completedAt)}</b></span>}
          </div>
        </section>

        {data.offer && <OfferSection token={token} offer={data.offer} onDecided={() => setReloadKey(k => k + 1)} />}

        {/* SERVISNÍ ZÁZNAM (po dokončení) */}
        {data.hasProtocol && data.protocolUrl && (
          <a href={data.protocolUrl} target="_blank" rel="noreferrer"
            className="block rounded-[20px] p-4 sm:p-5 bg-gradient-to-br from-[#2f2a22] to-[#4a3f2e] text-[#f5ecdc] shadow-[0_18px_40px_-24px_rgba(40,25,5,0.7)] group">
            <span className="text-xs text-[#e7c98d]">Hotovo</span>
            <span className="flex items-center justify-between gap-3 mt-1">
              <span>
                <span className="block text-lg sm:text-xl font-semibold text-white" style={C.serif}>Servisní záznam vašich hodinek</span>
                <span className="block text-xs sm:text-sm text-[#e9dfcc] mt-1">Co jsme udělali, jak teď jdou a jak se o ně starat.</span>
              </span>
              <span className="w-10 h-10 flex-shrink-0 rounded-[999px] bg-[#f3d79e] text-[#2a251e] flex items-center justify-center group-hover:translate-x-0.5 transition-transform"><ArrowRight className="w-4 h-4" /></span>
            </span>
          </a>
        )}

        {/* JAK TEĎ JDOU (po dokončení) */}
        {tg && r !== null && (
          <section className={`${C.card} p-4 sm:p-5`}>
            <h2 className="tracking-normal text-lg sm:text-xl font-semibold" style={C.serif}>Jak teď jdou</h2>
            <p className="text-base sm:text-lg leading-snug mt-1.5" style={C.serif}>
              {Math.round(Math.abs(r)) === 0 ? <>Jdou <b className={C.gold}>prakticky přesně</b>.</>
                : <>Za den se {r > 0 ? 'předběhnou' : 'opozdí'} zhruba o <b className={C.gold}>{sec(Math.round(Math.abs(r)))}</b>.</>}
            </p>
            <div className="grid grid-cols-2 gap-2.5 mt-3">
              {tg.amplitude !== null && (
                <div className="rounded-[14px] border border-[#ece3d3] bg-white px-3 py-2 text-xs sm:text-sm"><span className={`block text-[11px] ${C.muted}`}>Síla chodu</span><b className="font-semibold">{tg.amplitude >= 250 ? 'silná a zdravá' : tg.amplitude >= 200 ? 'dobrá' : 'jemnější'}</b></div>
              )}
              {tg.beatError !== null && (
                <div className="rounded-[14px] border border-[#ece3d3] bg-white px-3 py-2 text-xs sm:text-sm"><span className={`block text-[11px] ${C.muted}`}>Tikání</span><b className="font-semibold">{tg.beatError <= 0.5 ? 'krásně rovnoměrné' : tg.beatError <= 1 ? 'rovnoměrné' : 'trochu nerovnoměrné'}</b></div>
              )}
            </div>
          </section>
        )}

        {/* PRŮBĚH */}
        <section className={`${C.card} p-3.5 sm:p-5`}>
          <h2 className="tracking-normal text-base sm:text-lg font-semibold mb-2 sm:mb-3" style={C.serif}>Kde právě jsou</h2>
          <ol className="relative space-y-2 sm:space-y-3">
            <div className="absolute left-[11px] top-3 bottom-3 w-0.5 bg-[#ece3d3]" aria-hidden>
              <div 
                className="w-full bg-[#a8c9b2] transition-all duration-500" 
                style={{ height: `${Math.min(100, Math.max(0, ((step - 1) / (STEPS.length - 1)) * 100))}%` }} 
              />
            </div>
            {STEPS.map((s, i) => {
              const n = i + 1, isDone = step > n || (done && n === 5), isNow = step === n && !done;
              return (
                <li key={s.label} className="relative flex gap-3.5 items-start">
                  <span className={`relative z-10 w-6 h-6 flex-shrink-0 rounded-[999px] flex items-center justify-center text-[11px] font-semibold transition-all ${
                    isDone ? 'bg-[#e7f1e9] text-[#33674a]' : isNow ? 'bg-[#85611f] text-white shadow-[0_0_0_3.5px_#f6ecda]' : 'bg-white border-2 border-[#ece3d3] text-[#6b6254]'}`}>
                    {isDone ? <Check className="w-3.5 h-3.5" /> : n}
                  </span>
                  <span className="pt-0.5 min-w-0 flex-1">
                    <span className={`block text-xs sm:text-[14px] font-semibold leading-tight ${isDone || isNow ? C.ink : 'text-[#6b6254]'}`}>
                      {s.label}
                      {isNow && <span className="ml-2 text-[10px] sm:text-[11px] font-medium text-[#85611f] uppercase tracking-wider bg-[#f6ecda] px-1.5 py-0.5 rounded-[999px]">teď</span>}
                    </span>
                    <span className={`block text-[11px] sm:text-xs ${isNow ? C.muted : 'text-[#6b6254]'} leading-tight mt-0.5`}>
                      {s.desc}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* FOTKY */}
        {data.photos.length > 0 && (
          <section className={`${C.card} p-4 sm:p-5`}>
            <h2 className="tracking-normal text-lg sm:text-xl font-semibold mb-2.5" style={C.serif}>Fotky z dílny</h2>
            <div className="grid grid-cols-3 gap-2">
              {data.photos.map((ph, idx) => (
                <button key={idx} type="button" onClick={() => setActivePhoto(ph.url_cesta)} className="aspect-square rounded-[14px] overflow-hidden bg-[#f6ecda] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#a8803f]">
                  <img src={ph.url_cesta} alt={`Fotka ${idx + 1}`} className="w-full h-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-[10px] sm:text-[11px] text-[#6b6254] tracking-wider uppercase border-t border-[#ece3d3]/40">
        <div className="max-w-lg mx-auto px-4 flex flex-wrap items-center justify-center gap-2 truncate">
          <span className="font-mono font-medium">Zakázka č. {data.orderId}</span>
          <span className="text-[#c5baa7]">&bull;</span>
          <span className="tracking-widest text-[#6b6254]">Aurivon Atelier</span>
          <span className="text-[#c5baa7]">&bull;</span>
          <span className="text-[#6b6254]">Česká republika</span>
        </div>
      </footer>

      {activePhoto && (
        <div ref={photoDialog} role="dialog" aria-modal="true" aria-label="Zvětšená fotka" tabIndex={-1} className="outline-none fixed inset-0 z-50 bg-[#1d1914]/95 flex items-center justify-center p-4" onClick={() => setActivePhoto(null)}>
          <button type="button" onClick={() => setActivePhoto(null)} aria-label="Zavřít" className="absolute top-4 right-4 w-11 h-11 rounded-[999px] bg-white/10 text-white flex items-center justify-center"><X className="w-5 h-5" /></button>
          <img src={activePhoto} alt="Zvětšená fotka" className="max-h-[85vh] max-w-[92vw] object-contain rounded-[16px]" onClick={e => e.stopPropagation()} />
        </div>
      )}
    </>,
  );
}
