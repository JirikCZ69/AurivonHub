'use client';
import { CASE_MATERIALS } from '@/lib/caseMaterials';
import { partsCost as partsCostOf, saleIncomeCzk, servicePrice, totalCost as totalCostOf } from '@/lib/orderFinance';
import type { Order, OrderPartAssignment } from '@/types/domain';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
import { rememberRecentProtocol } from '@/lib/recentProtocol';
import { useEffect, useRef, useState, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { 
  ArrowLeft, Save, ExternalLink, Wrench, DollarSign, 
  Activity, ChevronDown, ChevronUp, Sparkles, Plus, X, Watch, Trash2, Film, Check, CheckCircle, Printer, Camera, Copy 
} from 'lucide-react';
import { PhotoGallery } from '@/components/PhotoGallery';
import { RecordingPanel } from '@/components/RecordingPanel';
import { InstagramIcon } from '@/components/ui/InstagramIcon';
import { AIListingGenerator } from '@/components/AIListingGenerator';
import { OfferPanel } from '@/components/OfferPanel';
import { SalesChannels } from '@/components/SalesChannels';
import { Card } from '@/components/ui/Card';

const CustomToggle = ({ 
  label, 
  checked, 
  onChange,
}: { 
  label: string; 
  checked: boolean; 
  onChange: (val: boolean) => void; 
}) => (
  <button 
    type="button"
    onClick={() => onChange(!checked)}
    className={`flex items-center gap-2 sm:gap-2.5 p-2 sm:p-2.5 border transition-all text-left min-w-0 touch-manipulation rounded-sm ${
      checked 
        ? 'bg-blue-600/15 border-blue-500 text-blue-500 dark:text-blue-400 font-semibold' 
        : 'bg-[var(--bg-main)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-slate-500'
    }`}
  >
    <div className={`w-4 h-4 flex-shrink-0 flex items-center justify-center border rounded-sm ${
      checked ? 'border-blue-500 bg-blue-600/30' : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
    }`}>
      {checked && <Check className="w-3 h-3 text-blue-500 dark:text-blue-400" />}
    </div>
    <span className="text-[10px] sm:text-[11px] font-semibold tracking-wider uppercase leading-tight select-none break-words hyphens-auto" lang="cs">
      {label}
    </span>
  </button>
);

type TgRecord = Record<string, { d: string; a: string; b: string }>;
const TG_POSITIONS = ['DU', 'DD', 'CL', 'CR', 'CU', 'CD'] as const;
const emptyTg = (): TgRecord => Object.fromEntries(TG_POSITIONS.map(p => [p, { d: '', a: '', b: '' }]));
const parseTg = (raw: unknown): TgRecord => {
  const base = emptyTg();
  if (typeof raw !== 'string' || !raw) return base;
  try {
    const parsed = JSON.parse(raw);
    for (const p of TG_POSITIONS) {
      const v = parsed?.[p];
      if (v) base[p] = { d: String(v.d ?? ''), a: String(v.a ?? ''), b: String(v.b ?? '') };
    }
  } catch { /* poškozený JSON → prázdné měření */ }
  return base;
};
const dayToIso = (day: string) => (day ? new Date(`${day}T12:00:00`).toISOString() : null);
const hasMeasurement = (rec: TgRecord) =>
  Object.values(rec).some(p => p.d.trim() !== '' || p.a.trim() !== '' || p.b.trim() !== '');

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const resolvedParams = use(params);
  const id = resolvedParams.id;
  
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'workbench' | 'market'>('workbench');
  const [showAllTgPositions, setShowAllTgPositions] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  /** Stav, který mezitím posunul Hub sám (měření z TG, schválená nabídka, natáčení). */
  const [autoNote, setAutoNote] = useState('');

  // Core Service Fields
  const [stav, setStav] = useState('');
  const [typZakazky, setTypZakazky] = useState('');
  const [model, setModel] = useState('');
  const [kalibr, setKalibr] = useState('');
  const [material, setMaterial] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [diagnostika, setDiagnostika] = useState('');
  const [dilyList, setDilyList] = useState<string[]>([]);
  const [novyDil, setNovyDil] = useState('');

  // Automatická tichá oprava pole po dopsání (onBlur)
  const autoFixField = async (value: string, setter: (update: (current: string) => string) => void) => {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length < 2) return;
    const needsFix = !/[áčďéěíňóřšťúůýž]/i.test(trimmed) || /^[a-z]/.test(trimmed);
    if (!needsFix) return;
    try {
      const res = await fetch('/api/ai/fix-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.text && data.text !== trimmed) {
          // Jen když hodinář mezitím nepsal dál.
          setter(current => (current.trim() === trimmed ? data.text : current));
        }
      }
    } catch { /* tichý fallback */ }
  };

  const handleAddDil = () => {
    const trimmed = novyDil.trim();
    if (!trimmed) return;
    if (!dilyList.includes(trimmed)) {
      setDilyList(prev => [...prev, trimmed]);
    }
    setNovyDil('');
  };

  const handleRemoveDil = (index: number) => {
    setDilyList(prev => prev.filter((_, i) => i !== index));
  };

  // Veřejnou adresu sledování zná server (TRACK_PUBLIC_BASE_URL).
  const trackUrl = order?.trackingToken ? `${order.trackBase ?? ''}/track/${order.trackingToken}` : '';
  const [copiedTrack, setCopiedTrack] = useState(false);
  const handleCopyTrackLink = async () => {
    if (!order?.trackingToken) return;
    const url = trackUrl;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Zkopírujte odkaz pro zákazníka:', url);
    }
    setCopiedTrack(true);
    setTimeout(() => setCopiedTrack(false), 2000);
  };
  
  // Finance & Commerce
  const [cenaOdhad, setCenaOdhad] = useState('');
  const [cenaPrace, setCenaPrace] = useState('');
  const [nakladyOstatni, setNakladyOstatni] = useState('');
  // Flip: skutečný nákup a prodej (Profit AI počítá zisk jen z nich)
  const [nakupniCena, setNakupniCena] = useState('');
  const [prodanoZa, setProdanoZa] = useState('');
  const [prodanoMena, setProdanoMena] = useState('CZK');
  const [prodanoKanal, setProdanoKanal] = useState('');
  const [prodanoKdy, setProdanoKdy] = useState('');
  const [poplatky, setPoplatky] = useState('');
  const [eshopPublikovano, setEshopPublikovano] = useState(false);
  const [eshopVelikost, setEshopVelikost] = useState('');
  const [eshopCifernikCs, setEshopCifernikCs] = useState('');
  const [eshopPopisCs, setEshopPopisCs] = useState('');
  const [eshopPopisEn, setEshopPopisEn] = useState('');
  const [eshopKondiceCs, setEshopKondiceCs] = useState('');

  // Compact Audit & Accessories
  const [audit, setAudit] = useState({ vlasecnice: false, vrypy: false, cifernik: false, sklo: false, lumi: false });
  const [prisl, setPrisl] = useState({ tah: false, kuze: false, pryz: false, spona: false, box: false, papiry: false });

  // Timegrapher (Swiss 6 positions: DU, DD, CL, CR, CU, CD)
  // Vstupní (při příjmu) a výstupní (po seřízení) měření jsou dvě samostatné sady dat.
  const [tgPhase, setTgPhase] = useState<'in' | 'out'>('in');
  const [tgIn, setTgIn] = useState<TgRecord>(emptyTg);
  const [tgOut, setTgOut] = useState<TgRecord>(emptyTg);
  const tg = tgPhase === 'in' ? tgIn : tgOut;
  const setTg = tgPhase === 'in' ? setTgIn : setTgOut;
  // Měření se posílá jen po ruční úpravě — jinak by uložení přepsalo hodnoty, které mezitím zapsal AurivonTG.
  const tgTouched = useRef({ in: false, out: false });

  useEffect(() => {
    let isMounted = true;
    fetch(`/api/orders/${id}`)
      .then(res => {
        if (!res.ok) throw new Error('Not found');
        return res.json();
      })
      .then(data => {
        if (!isMounted) return;
        setOrder(data);
        setStav(data.stav || 'Přijato');
        setTypZakazky(data.typ_zakazky || 'Oprava');
        setModel(data.model || '');
        setKalibr(data.kalibr || '');
        setMaterial(data.material_pouzdra || '');
        setSerialNumber(data.serial_number || '');
        setDiagnostika(data.diagnostika || '');
        if (data.chybejici_dily) {
          const parsed = data.chybejici_dily.split(',').map((s: string) => s.trim()).filter(Boolean);
          setDilyList(parsed);
        } else {
          setDilyList([]);
        }

        setCenaOdhad(data.cena_odhad?.toString() || '');
        setCenaPrace(data.cena_prace?.toString() || '');
        setNakladyOstatni(data.naklady_ostatni?.toString() || '');
        setNakupniCena(data.nakupni_cena?.toString() ?? '');
        setProdanoZa(data.prodano_za?.toString() ?? '');
        setProdanoMena(data.prodano_mena || 'CZK');
        setProdanoKanal(data.prodano_kanal || '');
        setProdanoKdy(data.prodano_kdy ? String(data.prodano_kdy).slice(0, 10) : '');
        setPoplatky(data.poplatky?.toString() ?? '');
        if (new URLSearchParams(window.location.search).get('tab') === 'market') setActiveTab('market');
        setEshopPublikovano(data.eshop_publikovano || false);
        setEshopVelikost(data.eshop_velikost || '');
        setEshopCifernikCs(data.eshop_cifernik_cs || '');
        setEshopPopisCs(data.eshop_popis_cs || '');
        setEshopPopisEn(data.eshop_popis_en || '');
        setEshopKondiceCs(data.eshop_kondice_cs || '');

        setAudit({
          vlasecnice: !!data.audit_vlasecnice,
          vrypy: !!data.audit_vrypy,
          cifernik: !!data.audit_cifernik,
          sklo: !!data.audit_sklo,
          lumi: !!data.audit_lumi
        });

        setPrisl({
          tah: !!data.prisl_tah,
          kuze: !!data.prisl_kuze,
          pryz: !!data.prisl_pryz,
          spona: !!data.prisl_spona,
          box: !!data.prisl_box,
          papiry: !!data.prisl_papiry
        });

        const parsedIn = parseTg(data.timegrapher_in);
        const parsedOut = parseTg(data.timegrapher_out);
        setTgIn(parsedIn);
        setTgOut(parsedOut);
        // Ve fázi seřizování a dál dává smysl rovnou ukázat výstupní měření.
        if (hasMeasurement(parsedOut) || ['Seřizování', 'Hotovo', 'Na prodej', 'Prodano'].includes(data.stav)) {
          setTgPhase('out');
        }
        setLoading(false);
      })
      .catch(() => {
        if (!isMounted) return;
        setError('Nepodařilo se načíst data zakázky.');
        setLoading(false);
      });

    return () => { isMounted = false; };
  }, [id]);

  // Hub posouvá stav i sám (TG, schválená nabídka, natáčení) → při návratu do okna a každých 15 s
  // načteme stav a měření znovu. Rozepsané změny se nepřepisují (stav jen když ho hodinář nezměnil,
  // měření jen když ho needitoval).
  const live = useRef({ stav: '', orderStav: '', saving: false, hasOut: false });
  useEffect(() => { live.current = { stav, orderStav: order?.stav || '', saving, hasOut: hasMeasurement(tgOut) }; });
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || live.current.saving || !live.current.orderStav) return;
      try {
        const r = await fetch(`/api/orders/${id}`, { cache: 'no-store' });
        if (!r.ok || !alive) return;
        const d = await r.json();
        if (!tgTouched.current.in) setTgIn(parseTg(d.timegrapher_in));
        if (!tgTouched.current.out) {
          const out = parseTg(d.timegrapher_out);
          setTgOut(out);
          // Přepne se jen při prvním příchodu výstupního měření, jinak by to hodináři bralo rozepsaný vstup.
          if (hasMeasurement(out) && !live.current.hasOut && !tgTouched.current.in) setTgPhase('out');
        }
        const { stav: mine, orderStav } = live.current;
        if (d.stav && d.stav !== orderStav) {
          setOrder(d);
          if (mine === orderStav) {
            setStav(d.stav);
            setAutoNote(`Hub posunul zakázku na „${d.stav === 'Prodano' ? 'Prodáno' : d.stav}“.`);
            setTimeout(() => setAutoNote(''), 6000);
          }
        }
      } catch { /* offline — zkusí se příště */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    const t = setInterval(refresh, 15000);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', refresh); clearInterval(t); };
  }, [id]);

  /** Jedno ťuknutí na fázi = uložení. Hotovo, Prodáno a Odevzdáno mají dopad navenek → potvrzení. */
  const goToState = (next: string) => {
    if (saving || next === stav) return;
    if (next === 'Hotovo' && !window.confirm('Dokončit zakázku? Vystaví se servisní protokol a Hub připraví návrhy postů.')) return;
    if (next === 'Prodano' && !window.confirm('Označit hodinky jako prodané?')) return;
    if ((next === 'Předáno' || next === 'Odevzdáno') && !window.confirm('Označit zakázku jako předanou zákazníkovi?')) return;
    handleSave(next);
  };

  /** Formulář převedený na pole zakázky. */
  const formFields = (txt: { model: string; diagnostika: string; material: string }): Record<string, unknown> => ({
    typ_zakazky: typZakazky,
    model: txt.model,
    kalibr,
    material_pouzdra: txt.material,
    serial_number: serialNumber,
    diagnostika: txt.diagnostika,
    chybejici_dily: dilyList.join(', '),
    cena_odhad: cenaOdhad.trim() === '' ? null : (parseFloat(cenaOdhad) || 0),
    cena_prace: cenaPrace.trim() === '' ? null : (parseFloat(cenaPrace) || 0),
    naklady_ostatni: parseFloat(nakladyOstatni) || 0,
    nakupni_cena: nakupniCena.trim() === '' ? null : (parseFloat(nakupniCena) || 0),
    prodano_za: prodanoZa.trim() === '' ? null : (parseFloat(prodanoZa) || 0),
    prodano_mena: prodanoZa.trim() === '' ? null : prodanoMena,
    prodano_kanal: prodanoKanal || null,
    prodano_kdy: dayToIso(prodanoKdy),
    poplatky: poplatky.trim() === '' ? null : (parseFloat(poplatky) || 0),
    eshop_publikovano: eshopPublikovano,
    eshop_velikost: eshopVelikost,
    eshop_cifernik_cs: eshopCifernikCs,
    eshop_popis_cs: eshopPopisCs,
    eshop_popis_en: eshopPopisEn,
    eshop_kondice_cs: eshopKondiceCs,
    audit_vlasecnice: audit.vlasecnice,
    audit_vrypy: audit.vrypy,
    audit_cifernik: audit.cifernik,
    audit_sklo: audit.sklo,
    audit_lumi: audit.lumi,
    prisl_tah: prisl.tah,
    prisl_kuze: prisl.kuze,
    prisl_pryz: prisl.pryz,
    prisl_spona: prisl.spona,
    prisl_box: prisl.box,
    prisl_papiry: prisl.papiry,
  });
  /** Hodnoty při načtení / posledním uložení; proti nim se pozná, co hodinář změnil. */
  const baseline = useRef<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!loading && order && !baseline.current) baseline.current = formFields({ model, diagnostika, material });
  });

  const handleSave = async (overrideStav?: string) => {
    if (saving) return;
    setError('');

    const targetStav = overrideStav || stav;
    const stavBefore = stav;

    // Hotovo už nic neblokuje: protokol vynechá, co v zakázce chybí (lib/protocol.ts).

    setSaving(true);
    if (overrideStav) {
      setStav(overrideStav);
    }

    try {
      let finalModel = model;
      let finalDiagnostika = diagnostika;
      let finalMaterial = material;

      // Automatické doplnění diakritiky před uložením pro všechna textová pole
      const fieldsToFix: Record<string, string> = {};
      if (model.trim() && (!/[áčďéěíňóřšťúůýž]/i.test(model) || /^[a-z]/.test(model))) {
        fieldsToFix.model = model.trim();
      }
      if (diagnostika.trim() && (!/[áčďéěíňóřšťúůýž]/i.test(diagnostika) || /^[a-z]/.test(diagnostika))) {
        fieldsToFix.diagnostika = diagnostika.trim();
      }
      if (material.trim() && (!/[áčďéěíňóřšťúůýž]/i.test(material) || /^[a-z]/.test(material))) {
        fieldsToFix.material_pouzdra = material.trim();
      }

      if (Object.keys(fieldsToFix).length > 0) {
        try {
          const fixRes = await fetch('/api/ai/fix-text', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: fieldsToFix }),
            signal: AbortSignal.timeout(8_000), // uložení nečeká na pomalou AI
          });
          if (fixRes.ok) {
            const fixData = await fixRes.json();
            if (fixData.fields?.model) {
              finalModel = fixData.fields.model;
              setModel(v => (v === model ? finalModel : v));
            }
            if (fixData.fields?.diagnostika) {
              finalDiagnostika = fixData.fields.diagnostika;
              setDiagnostika(v => (v === diagnostika ? finalDiagnostika : v));
            }
            if (fixData.fields?.material_pouzdra) {
              finalMaterial = fixData.fields.material_pouzdra;
              setMaterial(v => (v === material ? finalMaterial : v));
            }
          }
        } catch { /* neblokuje uložení */ }
      }

      const form = formFields({ model: finalModel, diagnostika: finalDiagnostika, material: finalMaterial });
      // Posílá se jen to, co se tady změnilo: uložení nepřepíše údaje upravené mezitím jinde (telefon, Hub, eBay).
      const base = baseline.current;
      const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => !base || base[k] !== v));
      const payload = {
        // Stav posíláme jen při skutečné změně — jinak by uložení vrátilo stav, který mezitím posunul Hub.
        ...(overrideStav || stav !== order?.stav ? { stav: targetStav } : {}),
        ...changed,
        ...(tgTouched.current.in ? { timegrapher_in: JSON.stringify(tgIn) } : {}),
        ...(tgTouched.current.out ? { timegrapher_out: JSON.stringify(tgOut) } : {}),
      };

      const res = await fetch(`/api/orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Uložení selhalo');
      }

      const updated = await res.json();
      setOrder(updated);
      baseline.current = form;
      // Datum prodeje doplňuje při přepnutí na Prodáno server.
      if (updated.prodano_kdy && !prodanoKdy) {
        const day = String(updated.prodano_kdy).slice(0, 10);
        setProdanoKdy(day);
        baseline.current = { ...form, prodano_kdy: dayToIso(day) };
      }
      tgTouched.current = { in: false, out: false };
      if (updated?.timegrapher_in !== undefined) setTgIn(parseTg(updated.timegrapher_in));
      if (updated?.timegrapher_out !== undefined) setTgOut(parseTg(updated.timegrapher_out));
      setSavedToast(true);

      if (targetStav === 'Hotovo') {
        const title = `${updated?.znacka || order?.znacka || ''} ${updated?.model || finalModel || order?.model || ''}`.trim() || `#${id}`;
        rememberRecentProtocol(Number(id), title);
        router.push('/dashboard');
        return;
      }

      setTimeout(() => setSavedToast(false), 2500);
    } catch (err) {
      setError(errMsg(err) || 'Chyba při ukládání');
      // Nepovedená změna fáze se nesmí tvářit jako uložená.
      if (overrideStav) setStav(stavBefore);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrder = async () => {
    if (deleting) return;
    const confirmed = window.confirm(`Opravdu chcete trvale smazat zakázku #${id} (${order?.znacka} ${order?.model || ''})? Tato akce je nevratná a smaže veškeré navázané fotky a historii.`);
    if (!confirmed) return;

    setDeleting(true);
    try {
      const res = await fetch(`/api/orders/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Smazání selhalo');
      }
      router.push('/orders');
    } catch (err) {
      setError(errMsg(err) || 'Chyba při mazání zakázky');
      setDeleting(false);
    }
  };

  const handleTgChange = (pos: string, field: 'd' | 'a' | 'b', val: string) => {
    tgTouched.current = { ...tgTouched.current, [tgPhase]: true };
    setTg(prev => ({
      ...prev,
      [pos]: {
        ...(prev[pos] || { d: '', a: '', b: '' }),
        [field]: val
      }
    }));
  };

  if (loading) {
    return <div className="p-12 text-center text-xs tracking-widest uppercase text-[var(--text-faint)]">Načítám zakázku...</div>;
  }

  if (!order) {
    return <div className="p-12 text-center text-red-400 text-xs tracking-widest uppercase">{error || 'Zakázka nenalezena'}</div>;
  }

  // Calculated totals
  const partsCost = partsCostOf(order);
  const num = (v: string) => (v.trim() === '' ? null : parseFloat(v) || 0);
  const totalCost = totalCostOf({ dily: order.dily, nakupni_cena: num(nakupniCena), naklady_ostatni: num(nakladyOstatni) });
  // Zisk: po prodeji ze skutečné ceny (− poplatky, € kurzem ČNB ke dni prodeje), jinak očekávaný z inzerované ceny.
  const soldReal = stav === 'Prodano' && prodanoZa.trim() !== '';
  const saleIncome = saleIncomeCzk({ prodano_za: num(prodanoZa), prodano_mena: prodanoMena, prodano_kurz: order.prodano_kurz, poplatky: num(poplatky) });
  const prodejniCena = soldReal ? (saleIncome ?? 0) : servicePrice({ cena_odhad: num(cenaOdhad), cena_prace: num(cenaPrace) });
  const profitPending = soldReal && saleIncome === null; // € prodej, kurz doplní server po uložení
  const netProfit = prodejniCena - totalCost;
  const profitMargin = prodejniCena > 0 ? Math.round((netProfit / prodejniCena) * 100) : 0;

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 short:space-y-3.5 pb-28 overflow-x-hidden w-full">
      
      {/* Top Navigation Bar - Unified Swiss Atelier Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center gap-2.5 min-w-0 w-full lg:w-auto">
          <Link 
            href="/orders" 
            className="h-8 w-8 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center justify-center flex-shrink-0 touch-manipulation"
            title="Zpět na přehled zakázek"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Watch className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] break-words">
                {order.znacka} {model || order.model}
              </h1>
              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-blue-500/10 border border-blue-500/30 text-blue-400 rounded-sm flex-shrink-0">
                #{order.id}
              </span>
              <span className={`text-[9.5px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-sm flex-shrink-0 font-semibold ${
                stav === 'Prodano' || stav === 'Předáno' || stav === 'Odevzdáno'
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-350 dark:border-slate-700'
                  : stav === 'Hotovo'
                  ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : 'bg-blue-500/10 border border-blue-500/30 text-blue-500 dark:text-blue-400'
              }`}>
                {stav === 'Prodano' ? 'Prodáno' : stav}
              </span>
            </div>
            <div className="text-[9.5px] sm:text-[10px] uppercase tracking-wider text-[var(--text-muted)] mt-0.5 font-mono flex items-center gap-1.5 flex-wrap">
              <span>Zákazník: <strong className="text-[var(--text-main)] font-semibold">{order.zakaznik?.jmeno}</strong></span>
              {order.zakaznik?.telefon && (
                <span>• {order.zakaznik.telefon}</span>
              )}
            </div>
          </div>
        </div>

        {/* Action Header Buttons - Clean, Uncluttered Luxury Actions */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full lg:w-auto justify-start lg:justify-end min-w-0">
          <button
            type="button"
            onClick={() => {
              if (activeTab !== 'workbench') setActiveTab('workbench');
              const input = document.getElementById('photo-gallery-file-input') as HTMLInputElement | null;
              if (input) {
                input.click();
              }
              const gallery = document.getElementById('order-photo-gallery');
              if (gallery) {
                gallery.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }}
            className="flex-1 sm:flex-none justify-center h-8 px-2.5 sm:px-3 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center gap-1.5 touch-manipulation min-w-[68px]"
            title="Nahrát fotografie k zakázce přímo zde"
          >
            <Camera className="w-3.5 h-3.5 flex-shrink-0" /> 
            <span>Foto</span>
          </button>

          {/* Protokol k tisku — jazyk se přepíná tlačítkem CZ/EN */}
          <ProtocolButton orderId={order.id} />

          {typZakazky !== 'Flip' && order.trackingToken && (
            <div className="inline-flex items-stretch h-8 rounded-sm border border-[var(--border-color)] overflow-hidden shadow-sm flex-shrink-0">
              <a
                href={trackUrl}
                target="_blank"
                rel="noreferrer"
                className="flex-1 justify-center px-2 sm:px-2.5 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[10px] sm:text-[11px] font-medium tracking-[0.1em] uppercase text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors flex items-center gap-1.5 touch-manipulation"
                title="Otevřít veřejné sledování pro zákazníka"
              >
                <ExternalLink className="w-3.5 h-3.5 flex-shrink-0" /> 
                <span>Sledování</span>
              </a>
              <button
                type="button"
                onClick={handleCopyTrackLink}
                className="w-8 sm:w-9 border-l border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-center touch-manipulation"
                title={copiedTrack ? "Zkopírováno do schránky!" : "Kopírovat odkaz na sledování pro zákazníka"}
                aria-label="Kopírovat odkaz na sledování"
              >
                {copiedTrack ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[var(--text-faint)] hover:text-[var(--text-main)]" />
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleDeleteOrder}
            disabled={deleting}
            className="flex-1 sm:flex-none justify-center h-8 px-2.5 sm:px-3 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 dark:bg-red-950/30 dark:hover:bg-red-950/50 dark:text-red-400 dark:border-red-800/60 text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase transition-colors rounded-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation min-w-[68px]"
            title="Trvale odstranit zakázku"
          >
            <Trash2 className="w-3.5 h-3.5 flex-shrink-0" /> 
            <span>{deleting ? 'Mazání...' : 'Smazat'}</span>
          </button>

          {typZakazky === 'Oprava' ? (
            stav === 'Hotovo' ? (
              <button
                type="button"
                onClick={() => goToState('Předáno')}
                disabled={saving}
                className="flex-1 sm:flex-none justify-center h-8 px-2.5 sm:px-3.5 bg-slate-700 hover:bg-slate-600 text-white border border-slate-600 text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase transition-colors rounded-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation shadow-sm min-w-[76px]"
                title="Označit zakázku jako předanou zákazníkovi"
              >
                <Check className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Předat</span>
              </button>
            ) : (stav !== 'Předáno' && stav !== 'Odevzdáno') ? (
              <button
                type="button"
                onClick={() => goToState('Hotovo')}
                disabled={saving}
                className="flex-1 sm:flex-none justify-center h-8 px-2.5 sm:px-3.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40 text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase transition-colors rounded-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation shadow-sm min-w-[76px]"
                title="Označit zakázku jako hotovou a vystavit servisní protokol"
              >
                <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Dokončit</span>
              </button>
            ) : null
          ) : (
            stav !== 'Hotovo' && stav !== 'Na prodej' && stav !== 'Prodano' ? (
              <button
                type="button"
                onClick={() => goToState('Hotovo')}
                disabled={saving}
                className="flex-1 sm:flex-none justify-center h-8 px-2.5 sm:px-3.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40 text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase transition-colors rounded-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation shadow-sm min-w-[76px]"
                title="Označit zakázku jako hotovou a vystavit servisní protokol"
              >
                <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Dokončit</span>
              </button>
            ) : null
          )}

          <button
            onClick={() => handleSave()}
            disabled={saving}
            className={`flex-1 sm:flex-none justify-center h-8 px-3.5 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.12em] sm:tracking-[0.15em] uppercase transition-colors rounded-sm shadow-sm flex items-center gap-1.5 disabled:opacity-50 touch-manipulation min-w-[72px] ${
              savedToast ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-blue-600 hover:bg-blue-500'
            }`}
          >
            {savedToast ? (
              <>
                <Check className="w-3.5 h-3.5 flex-shrink-0 text-white" />
                <span>Uloženo</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5 flex-shrink-0" /> 
                <span>{saving ? 'Ukládám...' : 'Uložit'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-950/30 border border-red-800 text-red-300 text-xs whitespace-pre-line leading-relaxed">
          {error}
        </div>
      )}

      {/* 2 Master Workspace Tabs - Ultra-Clean Swiss Atelier (Centered & Flush Indicator) */}
      <div className="flex items-stretch border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveTab('workbench')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-2 whitespace-nowrap min-w-0 outline-none focus:outline-none focus:ring-0 active:outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'workbench'
              ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
          }`}
        >
          <Wrench className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">Dílna</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('market')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-2 whitespace-nowrap min-w-0 outline-none focus:outline-none focus:ring-0 active:outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'market'
              ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
          }`}
        >
          <DollarSign className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">Finance</span>
        </button>
      </div>

      {/* VIEW 1: THE WORKBENCH (SERVIS & DÍLNA) */}
      {activeTab === 'workbench' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 animate-in fade-in duration-200">
          
          {/* LEFT COLUMN: Service Status & Inputs (7 cols) */}
          <div className="lg:col-span-7 flex flex-col gap-4 lg:gap-6">
            
            {/* Fáze zakázky — ťuknutím se rovnou uloží. Hub posouvá i sám (TG, nabídka, natáčení). */}
            <Card className="p-4 sm:p-5">
              <div className="flex items-baseline justify-between gap-2 mb-2.5">
                <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)]">Fáze zakázky</span>
                {autoNote && <span role="status" className="text-[10.5px] text-emerald-600 dark:text-emerald-400 animate-in fade-in">{autoNote}</span>}
              </div>
              {(() => {
                const isFlip = typZakazky === 'Flip';
                const steps = isFlip
                  ? ['Přijato', 'Diagnostika', 'Opravuje se', 'Seřizování', 'Hotovo', 'Na prodej', 'Prodano']
                  : ['Přijato', 'Diagnostika', 'Opravuje se', 'Seřizování', 'Hotovo', 'Předáno'];
                const cur = steps.indexOf(stav === 'Odevzdáno' || (!isFlip && stav === 'Prodano') ? 'Předáno' : stav);
                return (
                  <div className="flex flex-wrap gap-1.5">
                    {steps.map((s, i) => {
                      const done = cur > i, active = cur === i;
                      const locked = isFlip && s === 'Prodano' && stav !== 'Na prodej' && stav !== 'Prodano';
                      return (
                        <button key={s} type="button" disabled={saving || locked || (isFlip ? stav === 'Prodano' : (stav === 'Předáno' || stav === 'Odevzdáno'))} onClick={() => goToState(s)}
                          className={`h-9 px-3 rounded-full border text-[11px] font-semibold flex items-center gap-1.5 transition-all touch-manipulation disabled:cursor-not-allowed ${
                            active 
                              ? (s === 'Prodano' || s === 'Předáno'
                                  ? 'bg-slate-700 dark:bg-slate-800 border-slate-600 dark:border-slate-700 text-slate-100 shadow-sm scale-[1.03]'
                                  : 'bg-blue-600 border-blue-600 text-white shadow-sm scale-[1.03]')
                            : done ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/5 hover:bg-emerald-500/10'
                            : locked ? 'border-[var(--border-color)] text-[var(--text-faint)] opacity-40'
                            : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:border-blue-500 hover:text-[var(--text-main)]'}`}
                        >
                          {done && <Check className="w-3 h-3" />}
                          {s === 'Prodano' ? 'Prodáno' : s}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </Card>

            <Card className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-5">
              <div>
                <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1.5">Typ zakázky</label>
                <select 
                  value={typZakazky} 
                  onChange={e => setTypZakazky(e.target.value)}
                  className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500"
                >
                  <option value="Oprava">Zákaznický servis</option>
                  <option value="Flip">Ateliérový prodej</option>
                </select>
              </div>

              <div>
                <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1.5">Model hodinek</label>
                <input 
                  type="text" 
                  value={model} 
                  onChange={e => setModel(e.target.value)} 
                  onBlur={() => autoFixField(model, setModel)}
                  placeholder="Model" 
                  className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-sans"
                />
              </div>

              <div>
                <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1.5">Kalibr</label>
                <input 
                  type="text" 
                  value={kalibr} 
                  onChange={e => setKalibr(e.target.value)} 
                  placeholder="Kalibr" 
                  className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>
            </Card>

            {/* Diagnostic & Service Notes */}
            <Card className="space-y-4 p-5">
              <h2 className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-blue-400" /> Diagnostika a servisní záznam
              </h2>
              
              <div>
                <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1.5">Diagnostika a provedené práce</label>
                <textarea 
                  value={diagnostika} 
                  onChange={e => setDiagnostika(e.target.value)} 
                  onBlur={() => autoFixField(diagnostika, setDiagnostika)}
                  rows={4}
                  placeholder="Diagnostika a stav..." 
                  className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-sans resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1">Pouzdro</label>
                  <input 
                    type="text" 
                    value={material} 
                    onChange={e => setMaterial(e.target.value)} 
                    onBlur={() => autoFixField(material, setMaterial)}
                    list="case-materials"
                    placeholder="Materiál pouzdra" 
                    className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)]"
                  />
                  <datalist id="case-materials">
                    {CASE_MATERIALS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] mb-1">Sériové číslo</label>
                  <input 
                    type="text" 
                    value={serialNumber} 
                    onChange={e => setSerialNumber(e.target.value)} 
                    placeholder="Sériové číslo" 
                    className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] font-mono"
                  />
                </div>
              </div>
            </Card>

            {/* Cenová nabídka pro zákazníka (schválení na /track) */}
            <OfferPanel
              orderId={order.id}
              parts={(order.dily || []).flatMap(d => (d.dil ? [{ ...d, dil: d.dil }] : [])).map(d => ({
                nazev: d.dil.nazev,
                mnozstvi: d.mnozstvi || 1,
                // Zákazníkovi prodejní cena; nákupní jen když prodejní není vyplněná.
                cena: Number(d.dil.prodejni_cena || d.cena_kus_zapoctena) || 0,
              }))}
            />

            {/* Parts Used from Inventory */}
            <Card className="space-y-3 p-5">
              <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-2.5">
                <h2 className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-main)]">
                  Použité díly
                </h2>
                <span className="text-[10px] font-mono text-[var(--text-muted)]">
                  Celkem: <strong>{partsCost} Kč</strong>
                </span>
              </div>

              {order.dily?.length ? (
                <div className="divide-y divide-[var(--border-color)] text-xs">
                  {order.dily.map((d: OrderPartAssignment) => (
                    <div key={d.id} className="py-2 flex justify-between items-center">
                      <div>
                        <span className="font-semibold text-[var(--text-main)]">{d.dil?.nazev}</span>
                        <span className="text-[10px] text-[var(--text-faint)] ml-2 font-mono">({d.mnozstvi} ks)</span>
                      </div>
                      <span className="font-mono text-zinc-300">{(d.cena_kus_zapoctena ?? 0) * d.mnozstvi} Kč</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[10px] text-[var(--text-faint)] py-2 uppercase tracking-wider">
                  Zatím nebyly přiřazeny žádné díly.
                </p>
              )}
            </Card>

            {/* Missing Parts to Order (+ Adder) */}
            <Card className="space-y-3 p-5">
              <div className="flex justify-between items-center border-b border-[var(--border-color)] pb-2.5">
                <h2 className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-red-400" /> Chybějící součástky
                </h2>
                {dilyList.length > 0 && (
                  <span className="text-[10px] font-mono text-red-400 font-semibold">
                    {dilyList.length} {dilyList.length === 1 ? 'položka' : dilyList.length < 5 ? 'položky' : 'položek'}
                  </span>
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={novyDil}
                  onChange={e => setNovyDil(e.target.value)}
                  onBlur={() => autoFixField(novyDil, setNovyDil)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddDil();
                    }
                  }}
                  placeholder="Součástka..."
                  className="flex-1 px-3 h-8 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs focus:outline-none focus:border-blue-500 text-[var(--text-main)] rounded-sm"
                />
                <button
                  type="button"
                  onClick={handleAddDil}
                  className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-colors touch-manipulation"
                  title="Přidat součástku"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Přidat</span>
                </button>
              </div>

              {dilyList.length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-2">
                  {dilyList.map((dil, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-2 px-3 py-1 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-full font-medium"
                    >
                      <span>{dil}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveDil(idx)}
                        className="hover:text-red-200 focus:outline-none p-0.5"
                        title="Odebrat součástku"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[10px] text-[var(--text-faint)] py-1 uppercase tracking-wider">
                  Žádné chybějící součástky.
                </p>
              )}
            </Card>

            {/* Vstupní Audit (Stav & Vady) a Příslušenství - Stejný styl jako u vytváření zakázky */}
            <Card className="space-y-4 p-4 sm:p-5 lg:flex-1">
              <div>
                <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 mb-2.5">
                  <span className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                    Vstupní audit
                  </span>
                  <span className="text-[9px] text-[var(--text-faint)] font-mono uppercase">
                    {Object.values(audit).filter(Boolean).length} vybráno
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-2.5">
                  <CustomToggle label="Vlásečnice" checked={audit.vlasecnice} onChange={v => setAudit(prev => ({...prev, vlasecnice: v}))} />
                  <CustomToggle label="Hluboké Vrypy" checked={audit.vrypy} onChange={v => setAudit(prev => ({...prev, vrypy: v}))} />
                  <CustomToggle label="Poškozený Číselník" checked={audit.cifernik} onChange={v => setAudit(prev => ({...prev, cifernik: v}))} />
                  <CustomToggle label="Poškozené Sklo" checked={audit.sklo} onChange={v => setAudit(prev => ({...prev, sklo: v}))} />
                  <CustomToggle label="Chybějící Lumi" checked={audit.lumi} onChange={v => setAudit(prev => ({...prev, lumi: v}))} />
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--border-color)]">
                <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 mb-2.5">
                  <span className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                    Příslušenství
                  </span>
                  <span className="text-[9px] text-[var(--text-faint)] font-mono uppercase">
                    {Object.values(prisl).filter(Boolean).length} vybráno
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-2.5">
                  <CustomToggle label="Kovový Tah" checked={prisl.tah} onChange={v => setPrisl(prev => ({...prev, tah: v}))} />
                  <CustomToggle label="Kožený Řemen" checked={prisl.kuze} onChange={v => setPrisl(prev => ({...prev, kuze: v}))} />
                  <CustomToggle label="Pryžový Řemen" checked={prisl.pryz} onChange={v => setPrisl(prev => ({...prev, pryz: v}))} />
                  <CustomToggle label="Spona" checked={prisl.spona} onChange={v => setPrisl(prev => ({...prev, spona: v}))} />
                  <CustomToggle label="Box" checked={prisl.box} onChange={v => setPrisl(prev => ({...prev, box: v}))} />
                  <CustomToggle label="Dokumentace" checked={prisl.papiry} onChange={v => setPrisl(prev => ({...prev, papiry: v}))} />
                </div>
              </div>
            </Card>

          </div>

          {/* RIGHT COLUMN: Gallery & Timegrapher (5 cols) */}
          <div className="lg:col-span-5 flex flex-col gap-4 lg:gap-6">
            
            {/* 1. Timegrapher Box (Clean Light/Dark Adaptive Horology Digits) */}
            <Card className="space-y-3.5 p-4 sm:p-5">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                <h2 className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-500" /> Timegrapher
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAllTgPositions(!showAllTgPositions)}
                  className="text-[9px] uppercase tracking-wider font-semibold text-blue-500 dark:text-blue-400 hover:underline flex items-center gap-1"
                >
                  {showAllTgPositions ? 'Skrýt polohy' : 'Všech 6 poloh'} {showAllTgPositions ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>

              {/* Vstupní vs. výstupní měření */}
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm" role="tablist" aria-label="Fáze měření">
                {([['in', 'Vstup (příjem)', tgIn], ['out', 'Výstup (po seřízení)', tgOut]] as const).map(([phase, label, rec]) => (
                  <button
                    key={phase}
                    type="button"
                    role="tab"
                    aria-selected={tgPhase === phase}
                    onClick={() => setTgPhase(phase)}
                    className={`h-7 text-[9.5px] uppercase tracking-wider font-semibold rounded-sm transition-colors flex items-center justify-center gap-1.5 touch-manipulation ${
                      tgPhase === phase ? 'bg-[var(--bg-card)] text-[var(--text-main)] shadow-sm border border-[var(--border-strong)]' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'
                    }`}
                  >
                    {label}
                    {hasMeasurement(rec) && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-label="vyplněno" />}
                  </button>
                ))}
              </div>

              {/* Main Position DU (Dial Up) */}
              <div className="p-3 sm:p-3.5 bg-[var(--bg-main)] border border-[var(--border-strong)] rounded-sm">
                <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-2">
                  Poloha DU • Číselník nahoře
                </span>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Odchylka</span>
                    <input 
                      type="text" 
                      value={tg.DU?.d || ''} 
                      onChange={e => handleTgChange('DU', 'd', e.target.value)}
                      placeholder="—"
                      inputMode="decimal"
                      aria-label="Odchylka DU v s/d"
                      className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-emerald-600 dark:text-emerald-400 focus:outline-none focus:border-emerald-500 rounded-sm"
                    />
                    <span className="text-[9px] font-mono text-[var(--text-muted)]">s/d</span>
                  </div>
                  <div>
                    <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Amplituda</span>
                    <input 
                      type="text" 
                      value={tg.DU?.a || ''} 
                      onChange={e => handleTgChange('DU', 'a', e.target.value)}
                      placeholder="—"
                      inputMode="decimal"
                      aria-label="Amplituda DU ve stupních"
                      className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
                    />
                    <span className="text-[9px] font-mono text-[var(--text-muted)]">°</span>
                  </div>
                  <div>
                    <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Beat Error</span>
                    <input 
                      type="text" 
                      value={tg.DU?.b || ''} 
                      onChange={e => handleTgChange('DU', 'b', e.target.value)}
                      placeholder="—"
                      inputMode="decimal"
                      aria-label="Beat error DU v ms"
                      className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
                    />
                    <span className="text-[9px] font-mono text-[var(--text-muted)]">ms</span>
                  </div>
                </div>
              </div>

              {/* Expandable 5 Swiss Positions */}
              {showAllTgPositions && (
                <div className="space-y-1.5 pt-2 border-t border-[var(--border-color)]">
                  <span className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold block">
                    Referenční polohy • DD, CL, CR, CU, CD
                  </span>
                  {(['DD', 'CL', 'CR', 'CU', 'CD'] as const).map(pos => (
                    <div key={pos} className="grid grid-cols-4 gap-2 items-center text-xs p-2 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
                      <span className="font-bold font-mono text-[10px] text-[var(--text-muted)]">{pos}</span>
                      <input 
                        type="text" 
                        value={tg[pos]?.d || ''} 
                        onChange={e => handleTgChange(pos, 'd', e.target.value)} 
                        placeholder="s/d" 
                        className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-emerald-600 dark:text-emerald-400 rounded-sm focus:outline-none"
                      />
                      <input 
                        type="text" 
                        value={tg[pos]?.a || ''} 
                        onChange={e => handleTgChange(pos, 'a', e.target.value)} 
                        placeholder="amp °" 
                        className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] rounded-sm focus:outline-none"
                      />
                      <input 
                        type="text" 
                        value={tg[pos]?.b || ''} 
                        onChange={e => handleTgChange(pos, 'b', e.target.value)} 
                        placeholder="beat ms" 
                        className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] rounded-sm focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* 2. Photo Gallery (Directly visible while working!) */}
            <PhotoGallery orderId={parseInt(id)} />

            {/* 3. Záznam z iPhonu (nahrávání, příprava, synchronizace značek) */}
            {/* Poslední karta se natáhne, ať oba sloupce končí dole stejně. */}
            <div className="lg:flex-1 flex flex-col [&>*]:flex-1">
              <RecordingPanel orderId={parseInt(id)} />
            </div>

          </div>
        </div>
      )}

      {/* VIEW 2: THE MARKET (PRODEJ, FINANCE & AI) */}
      {activeTab === 'market' && (
        <div className="space-y-3.5 sm:space-y-4 animate-in fade-in duration-200">
          
          {/* FINANCE — jedna karta: náklady, cena / prodej a zisk vedle sebe */}
          <Card className="p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-emerald-500" /> Finance
              </h2>
              <span className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-sm border ${
                netProfit >= 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30'}`}>
                Marže: {profitPending ? '—' : `${profitMargin}%`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_12rem] lg:grid-cols-[1fr_15rem] gap-4">
              <div className="space-y-4 min-w-0">
                {/* Náklady */}
                <div>
                  <p className={FIN.sec}>Náklady</p>
                  <div className={`grid gap-2.5 ${typZakazky === 'Flip' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>
                    {typZakazky === 'Flip' && <MoneyInput label="Nákupní cena" value={nakupniCena} onChange={setNakupniCena} placeholder="0" />}
                    <div>
                      <label className={FIN.lbl}>Díly</label>
                      <div className="h-[34px] px-3 bg-[var(--bg-main)] border border-[var(--border-strong)] rounded-sm flex items-center justify-between">
                        <span className="text-sm font-mono font-semibold text-[var(--text-main)]">{partsCost.toLocaleString('cs-CZ')} Kč</span>
                        <button type="button" onClick={() => setActiveTab('workbench')} className="text-[9px] uppercase tracking-wider text-blue-500 dark:text-blue-400 hover:underline font-mono">Dílna &rarr;</button>
                      </div>
                    </div>
                    <MoneyInput label="Ostatní náklady" value={nakladyOstatni} onChange={setNakladyOstatni} placeholder="0" />
                  </div>
                </div>

                {/* Cena a prodej */}
                <div>
                  <p className={FIN.sec}>{typZakazky === 'Flip' ? 'Prodej' : 'Cena'}</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <MoneyInput label={typZakazky === 'Flip' ? 'Inzerovaná cena' : 'Cena pro klienta'} value={cenaOdhad} onChange={setCenaOdhad} accent />
                    {typZakazky === 'Flip' && (
                      <>
                        <div>
                          <label className={FIN.lbl}>Prodáno za</label>
                          <div className="flex">
                            <input type="number" inputMode="decimal" min={0} value={prodanoZa} onChange={e => setProdanoZa(e.target.value)} placeholder="0"
                              className={`${FIN.inp} rounded-r-none border-r-0 min-w-0`} />
                            <select value={prodanoMena} onChange={e => setProdanoMena(e.target.value)} title="Měna prodeje"
                              className="h-[34px] w-14 flex-shrink-0 px-1 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm rounded-l-none">
                              <option value="CZK">Kč</option><option value="EUR">€</option>
                            </select>
                          </div>
                        </div>
                        <MoneyInput label="Poplatky + poštovné" value={poplatky} onChange={setPoplatky} placeholder="0" unit={prodanoMena === 'EUR' ? '€' : 'Kč'} />
                        <div>
                          <label className={FIN.lbl}>Kde se prodalo</label>
                          <select value={prodanoKanal} onChange={e => setProdanoKanal(e.target.value)} className={FIN.sel}>
                            <option value="">—</option><option value="web">Web</option><option value="ebay">eBay</option><option value="aukro">Aukro</option><option value="osobne">Osobně</option><option value="jine">Jinak</option>
                          </select>
                        </div>
                        <div>
                          <label className={FIN.lbl}>Datum prodeje</label>
                          <input type="date" value={prodanoKdy} onChange={e => setProdanoKdy(e.target.value)} className={FIN.sel} />
                        </div>
                      </>
                    )}
                  </div>
                  {typZakazky === 'Flip' && stav === 'Prodano' && prodanoZa.trim() === '' && cenaOdhad && (
                    <button type="button" onClick={() => setProdanoZa(cenaOdhad)} className="mt-2 text-[10px] text-amber-500 hover:underline">
                      Doplnit inzerovanou cenu ({Number(cenaOdhad).toLocaleString('cs-CZ')} Kč)
                    </button>
                  )}
                </div>
              </div>

              {/* Souhrn */}
              <div className="p-3.5 bg-[var(--bg-main)] border border-[var(--border-strong)] rounded-sm flex flex-col justify-between gap-3">
                <div>
                  <span className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold block">
                    {soldReal ? 'Skutečný zisk' : typZakazky === 'Flip' ? 'Očekávaný zisk' : 'Čistý zisk'}
                  </span>
                  <span className={`text-xl font-bold font-mono ${profitPending ? 'text-[var(--text-faint)]' : netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                    {profitPending ? 'po uložení' : `${netProfit < 0 ? '−' : ''}${Math.abs(Math.round(netProfit)).toLocaleString('cs-CZ')} Kč`}
                  </span>
                </div>
                <dl className="text-[11px] font-mono space-y-1 border-t border-[var(--border-color)] pt-2.5">
                  <div className="flex justify-between gap-2"><dt className="text-[var(--text-faint)] font-sans">{soldReal ? 'Příjem' : 'Cena'}</dt><dd className="text-[var(--text-main)]">{profitPending ? '—' : `${Math.round(prodejniCena).toLocaleString('cs-CZ')} Kč`}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-[var(--text-faint)] font-sans">Náklady</dt><dd className="text-[var(--text-main)]">−{Math.round(totalCost).toLocaleString('cs-CZ')} Kč</dd></div>
                </dl>
              </div>
            </div>
          </Card>

          {/* Direct Shortcut to IG Media Studio */}
          <div className="p-3.5 sm:p-4 bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5">
              <InstagramIcon className="w-4 h-4 text-pink-500 flex-shrink-0" />
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-main)]">
                  Média a sociální sítě
                </h3>
              </div>
            </div>

            <Link
              href="/media"
              className="h-7 px-3 bg-pink-500/10 hover:bg-pink-500/20 text-pink-600 dark:text-pink-400 border border-pink-500/30 text-[10px] font-semibold uppercase tracking-wider rounded-sm transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap self-start sm:self-auto touch-manipulation"
            >
              <InstagramIcon className="w-3.5 h-3.5" />
              <span>Otevřít IG Návrhy &rarr;</span>
            </Link>
          </div>

          {/* E-Shop Aurivon (Clean, Minimalist Portfolio) - Only for Flip / Prodej */}
          {typZakazky === 'Flip' && (
            <Card className="p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[var(--border-color)] pb-3 gap-2">
                <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" /> Prezentace pro web
                </h2>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input 
                    type="checkbox" 
                    checked={eshopPublikovano} 
                    onChange={e => setEshopPublikovano(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--border-strong)] text-blue-600 focus:ring-0" 
                  />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-main)]">
                    Publikovat na webu
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                <div>
                  <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">Průměr pouzdra</label>
                  <input 
                    type="text" 
                    value={eshopVelikost} 
                    onChange={e => setEshopVelikost(e.target.value)} 
                    placeholder="36 mm" 
                    className="w-full px-2.5 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
                  />
                </div>

                <div>
                  <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">Číselník</label>
                  <input 
                    type="text" 
                    value={eshopCifernikCs} 
                    onChange={e => setEshopCifernikCs(e.target.value)} 
                    placeholder="Ciferník" 
                    className="w-full px-2.5 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
                  />
                </div>

                <div>
                  <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">Stav hodinek</label>
                  <input 
                    type="text" 
                    value={eshopKondiceCs} 
                    onChange={e => setEshopKondiceCs(e.target.value)} 
                    placeholder="Stav hodinek" 
                    className="w-full px-2.5 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Popis v češtině</label>
                    <button
                      type="button"
                      onClick={() => {
                        const desc = `Originální ${order?.znacka} ${order?.model || ''}. Kompletně vyčištěno a seřízeno v ateliéru Aurivon. Přesnost chodu v normě, připraveno k nošení.`;
                        setEshopPopisCs(desc);
                      }}
                      className="text-[8.5px] uppercase tracking-wider text-blue-500 dark:text-blue-400 hover:underline font-semibold"
                    >
                      Vložit šablonu
                    </button>
                  </div>
                  <textarea 
                    value={eshopPopisCs} 
                    onChange={e => setEshopPopisCs(e.target.value)} 
                    rows={3}
                    placeholder="Popis hodinek pro web..." 
                    className="w-full p-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 resize-none font-sans rounded-sm"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Popis v angličtině</label>
                    <button
                      type="button"
                      onClick={() => {
                        const desc = `Authentic vintage ${order?.znacka} ${order?.model || ''} timepiece. Fully overhauled, cleaned and regulated by Aurivon atelier. Ready for daily wear.`;
                        setEshopPopisEn(desc);
                      }}
                      className="text-[8.5px] uppercase tracking-wider text-blue-500 dark:text-blue-400 hover:underline font-semibold"
                    >
                      Vložit šablonu
                    </button>
                  </div>
                  <textarea 
                    value={eshopPopisEn} 
                    onChange={e => setEshopPopisEn(e.target.value)} 
                    rows={3}
                    placeholder="English description..." 
                    className="w-full p-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 resize-none font-sans rounded-sm"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Prodejní kanály: Aukro (ke zkopírování) a eBay (Sell API) */}
          {typZakazky === 'Flip' && (
            <SalesChannels key={order.stav} orderId={order.id} orderState={order.stav} />
          )}

          {/* AI Listing Generator (Simple, Intuitive, 100% Responsive) - Only for Flip / Prodej */}
          {typZakazky === 'Flip' && (
            <AIListingGenerator
              orderId={parseInt(id)}
              initialEbayId={order?.ebayItemId}
              initialIgUrl={order?.instagramUrl}
            />
          )}

        </div>
      )}

    </div>
  );
}

// ── Finance: sdílené styly a pole s měnou ──
const FIN = {
  lbl: 'block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1',
  inp: 'w-full h-[34px] px-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm placeholder:text-[var(--text-faint)] placeholder:text-[11px] placeholder:font-sans',
  sel: 'w-full h-[34px] px-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm',
  sec: 'text-[9px] uppercase tracking-[0.2em] text-[var(--text-muted)] font-semibold mb-2',
};

function MoneyInput({ label, value, onChange, placeholder = '0', unit = 'Kč', accent }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; unit?: string; accent?: boolean }) {
  return (
    <div>
      <label className={FIN.lbl}>{label}</label>
      <div className="relative">
        <input type="number" inputMode="decimal" min={0} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
          className={`${FIN.inp} pr-9 ${accent ? 'font-bold text-emerald-600 dark:text-emerald-400 focus:border-emerald-500' : ''}`} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[var(--text-faint)] pointer-events-none">{unit}</span>
      </div>
    </div>
  );
}

/** Oficiální A4 protokol k tisku. Vpravo přepínač jazyka (CZ ↔ EN, pamatuje si poslední volbu), vlevo otevření. */
function ProtocolButton({ orderId }: { orderId: number }) {
  // Tlačítko se vykreslí až po načtení zakázky (na klientu), takže čtení localStorage tu hydrataci nerozbije.
  const [lang, setLang] = useState<'cs' | 'en'>(() => {
    try { return localStorage.getItem('aurivon_protocol_lang') === 'en' ? 'en' : 'cs'; } catch { return 'cs'; }
  });
  const toggle = () => {
    const next = lang === 'cs' ? 'en' : 'cs';
    setLang(next);
    try { localStorage.setItem('aurivon_protocol_lang', next); } catch { /* nevadí */ }
  };
  return (
    <div className="flex-1 sm:flex-none flex h-8 min-w-[110px] border border-[var(--border-color)] rounded-sm overflow-hidden">
      <a
        href={`/api/orders/${orderId}/protocol?lang=${lang}`}
        target="_blank"
        rel="noreferrer"
        className="flex-1 justify-center px-2 sm:px-2.5 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[10px] font-medium tracking-[0.1em] uppercase text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors flex items-center gap-1.5 touch-manipulation"
        title={lang === 'cs' ? 'Servisní protokol k tisku (česky)' : 'Service protocol for printing (English)'}
      >
        <Printer className="w-3.5 h-3.5 flex-shrink-0" />
        <span>Protokol</span>
      </a>
      <button
        type="button"
        onClick={toggle}
        className="w-9 border-l border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] text-[10px] font-semibold tracking-[0.1em] uppercase text-[var(--text-main)] transition-colors flex items-center justify-center touch-manipulation"
        title="Přepnout jazyk protokolu"
        aria-label={`Jazyk protokolu: ${lang === 'cs' ? 'čeština' : 'angličtina'} — klepnutím přepnout`}
      >
        {lang === 'cs' ? 'CZ' : 'EN'}
      </button>
    </div>
  );
}
