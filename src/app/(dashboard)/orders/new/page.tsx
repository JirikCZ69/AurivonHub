'use client';
import { CASE_MATERIALS } from '@/lib/caseMaterials';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, Check, Plus, X, Watch } from 'lucide-react';

const CustomToggle = ({ 
  label, 
  checked, 
  onChange,
  onDelete,
}: { 
  label: string; 
  checked: boolean; 
  onChange: (val: boolean) => void;
  onDelete?: () => void;
}) => (
  <div className="relative flex items-stretch min-w-0">
    <button 
      type="button"
      onClick={() => onChange(!checked)}
      className={`flex-1 flex items-center gap-2 sm:gap-2.5 p-2 sm:p-2.5 border transition-all text-left min-w-0 touch-manipulation ${
        checked 
          ? 'bg-blue-600/15 border-blue-500 text-blue-400' 
          : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-slate-500'
      }`}
    >
      <div className={`w-4 h-4 flex-shrink-0 flex items-center justify-center border ${
        checked ? 'border-blue-500 bg-blue-600/30' : 'border-[var(--border-strong)] bg-[var(--bg-main)]'
      }`}>
        {checked && <Check className="w-3 h-3 text-blue-400" />}
      </div>
      <span className="text-[10px] sm:text-[11px] font-semibold tracking-wider uppercase leading-tight break-words select-none">
        {label}
      </span>
    </button>
    {onDelete && (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        className="w-7 bg-[var(--bg-card)] hover:bg-red-500/20 text-[var(--text-faint)] hover:text-red-400 border-y border-r border-[var(--border-strong)] flex items-center justify-center transition-colors touch-manipulation flex-shrink-0"
        title="Odebrat vlastní položku"
      >
        <X className="w-3 h-3" />
      </button>
    )}
  </div>
);

export default function NewOrderPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  
  const [typZakazky, setTypZakazky] = useState('Oprava');
  const [zakaznikJmeno, setZakaznikJmeno] = useState('');
  const [znacka, setZnacka] = useState('');
  const [model, setModel] = useState('');
  const [kalibr, setKalibr] = useState('');
  const [material, setMaterial] = useState('');
  const [isCustomMaterial, setIsCustomMaterial] = useState(false);
  const [cenaOdhad, setCenaOdhad] = useState('');
  const [dilyList, setDilyList] = useState<string[]>([]);
  const [novyDil, setNovyDil] = useState('');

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
  
  const [audit, setAudit] = useState({ vlasecnice: false, vrypy: false, cifernik: false, sklo: false, lumi: false });
  const [customAudit, setCustomAudit] = useState<{ id: string; label: string; checked: boolean }[]>([]);
  const [newCustomAuditText, setNewCustomAuditText] = useState('');

  const [prisl, setPrisl] = useState({ tah: false, kuze: false, pryz: false, spona: false, box: false, papiry: false, nic: false });
  const [customPrisl, setCustomPrisl] = useState<{ id: string; label: string; checked: boolean }[]>([]);
  const [newCustomPrislText, setNewCustomPrislText] = useState('');

  const handleAddCustomAudit = () => {
    const trimmed = newCustomAuditText.trim();
    if (!trimmed) return;
    if (!customAudit.some(c => c.label.toLowerCase() === trimmed.toLowerCase())) {
      setCustomAudit(prev => [...prev, { id: Date.now().toString(), label: trimmed, checked: true }]);
    }
    setNewCustomAuditText('');
  };

  const handleAddCustomPrisl = () => {
    const trimmed = newCustomPrislText.trim();
    if (!trimmed) return;
    if (!customPrisl.some(c => c.label.toLowerCase() === trimmed.toLowerCase())) {
      setCustomPrisl(prev => [...prev, { id: Date.now().toString(), label: trimmed, checked: true }]);
    }
    setNewCustomPrislText('');
  };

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (!znacka || !model) {
      setError('Vyplňte prosím značku a model.');
      return;
    }

    setSaving(true);
    setError('');

    const checkedCustomAudit = customAudit.filter(c => c.checked).map(c => c.label);
    const checkedCustomPrisl = customPrisl.filter(c => c.checked).map(c => c.label);

    try {
      let finalZakaznik = typZakazky === 'Flip' && !zakaznikJmeno ? 'Interní Flip' : zakaznikJmeno;
      let finalZnacka = znacka;
      let finalModel = model;
      let finalMaterial = material;

      // Automatické doplnění diakritiky před odesláním pro všechna textová pole
      const fieldsToFix: Record<string, string> = {};
      if (finalZakaznik.trim() && finalZakaznik !== 'Interní Flip' && (!/[áčďéěíňóřšťúůýž]/i.test(finalZakaznik) || /^[a-z]/.test(finalZakaznik))) {
        fieldsToFix.zakaznik_jmeno = finalZakaznik.trim();
      }
      if (finalZnacka.trim() && /^[a-z]/.test(finalZnacka)) {
        fieldsToFix.znacka = finalZnacka.trim();
      }
      if (finalModel.trim() && (!/[áčďéěíňóřšťúůýž]/i.test(finalModel) || /^[a-z]/.test(finalModel))) {
        fieldsToFix.model = finalModel.trim();
      }
      if (finalMaterial.trim() && (!/[áčďéěíňóřšťúůýž]/i.test(finalMaterial) || /^[a-z]/.test(finalMaterial))) {
        fieldsToFix.material_pouzdra = finalMaterial.trim();
      }

      if (Object.keys(fieldsToFix).length > 0) {
        try {
          const fixRes = await fetch('/api/ai/fix-text', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: fieldsToFix }),
          });
          if (fixRes.ok) {
            const fixData = await fixRes.json();
            if (fixData.fields?.zakaznik_jmeno) {
              finalZakaznik = fixData.fields.zakaznik_jmeno;
              setZakaznikJmeno(finalZakaznik);
            }
            if (fixData.fields?.znacka) {
              finalZnacka = fixData.fields.znacka;
              setZnacka(finalZnacka);
            }
            if (fixData.fields?.model) {
              finalModel = fixData.fields.model;
              setModel(finalModel);
            }
            if (fixData.fields?.material_pouzdra) {
              finalMaterial = fixData.fields.material_pouzdra;
              setMaterial(finalMaterial);
            }
          }
        } catch { /* neblokuje uložení */ }
      }

      const payload: Record<string, unknown> = {
        typ_zakazky: typZakazky,
        zakaznik_jmeno: finalZakaznik,
        znacka: finalZnacka,
        model: finalModel,
        kalibr,
        material_pouzdra: finalMaterial,
        cena_odhad: cenaOdhad,
        stav: 'Přijato',
        // Pokud je to Flip, audit a příslušenství ignorujeme, necháme false/null
        audit_vlasecnice: typZakazky === 'Oprava' ? audit.vlasecnice : false,
        audit_vrypy: typZakazky === 'Oprava' ? audit.vrypy : false,
        audit_cifernik: typZakazky === 'Oprava' ? audit.cifernik : false,
        audit_sklo: typZakazky === 'Oprava' ? audit.sklo : false,
        audit_lumi: typZakazky === 'Oprava' ? audit.lumi : false,
        audit_jine: typZakazky === 'Oprava' && checkedCustomAudit.length > 0 ? checkedCustomAudit.join(', ') : null,
        prisl_tah: typZakazky === 'Oprava' ? prisl.tah : false,
        prisl_kuze: typZakazky === 'Oprava' ? prisl.kuze : false,
        prisl_pryz: typZakazky === 'Oprava' ? prisl.pryz : false,
        prisl_spona: typZakazky === 'Oprava' ? prisl.spona : false,
        prisl_box: typZakazky === 'Oprava' ? prisl.box : false,
        prisl_papiry: typZakazky === 'Oprava' ? prisl.papiry : false,
        prisl_nic: typZakazky === 'Oprava' ? prisl.nic : false, 
        prisl_jine: typZakazky === 'Oprava' && checkedCustomPrisl.length > 0 ? checkedCustomPrisl.join(', ') : null,
        chybejici_dily: typZakazky === 'Oprava' && dilyList.length > 0 ? dilyList.join(', ') : null,
      };

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Neznámá chyba při vytváření');
      }
      router.push('/orders');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Neznámá chyba');
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-5xl mx-auto space-y-4 sm:space-y-8 pb-32">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link 
            href="/orders" 
            className="h-8 w-8 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center justify-center flex-shrink-0"
            title="Zpět na přehled zakázek"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Watch className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            Nová Zakázka
          </h1>
        </div>
        <button 
          type="submit" 
          form="new-order-form" 
          disabled={saving} 
          className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-colors disabled:opacity-50 flex-shrink-0 touch-manipulation"
        >
          <Save className="w-3.5 h-3.5" /> 
          <span>{saving ? 'Vytvářím...' : 'Uložit'}</span>
        </button>
      </div>

      {error && (
        <div className="p-4 bg-red-950/30 border border-red-900/50 text-red-400 text-sm">
          {error}
        </div>
      )}

      <form id="new-order-form" onSubmit={handleSubmit} className="space-y-6 sm:space-y-8">
        {/* Typ zakázky - Unified Atelier Tab Bar */}
        <div className="flex items-stretch border-b border-[var(--border-color)]">
          <button
            type="button"
            onClick={() => setTypZakazky('Oprava')}
            className={`flex-1 py-2.5 sm:py-3 text-[10.5px] sm:text-xs uppercase tracking-[0.14em] sm:tracking-[0.16em] font-semibold transition-all border-b-2 flex items-center justify-center gap-2 whitespace-nowrap min-w-0 outline-none select-none -mb-px touch-manipulation leading-none ${
              typZakazky === 'Oprava'
                ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
                : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
            }`}
          >
            <span>Zákaznický servis</span>
          </button>
          <button
            type="button"
            onClick={() => setTypZakazky('Flip')}
            className={`flex-1 py-2.5 sm:py-3 text-[10.5px] sm:text-xs uppercase tracking-[0.14em] sm:tracking-[0.16em] font-semibold transition-all border-b-2 flex items-center justify-center gap-2 whitespace-nowrap min-w-0 outline-none select-none -mb-px touch-manipulation leading-none ${
              typZakazky === 'Flip'
                ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
                : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
            }`}
          >
            <span>Ateliérový prodej</span>
          </button>
        </div>

        <section className="space-y-4 sm:space-y-6">
          <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)] border-b border-[var(--border-color)] pb-2">Základní údaje</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6 animate-in fade-in">
            {typZakazky === 'Oprava' && (
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">Zákazník</label>
                <input 
                  required 
                  type="text" 
                  value={zakaznikJmeno} 
                  onChange={e => setZakaznikJmeno(e.target.value)} 
                  onBlur={() => autoFixField(zakaznikJmeno, setZakaznikJmeno)}
                  placeholder="Jméno a příjmení"
                  className="w-full px-4 py-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)]" 
                />
              </div>
            )}
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">Značka</label>
              <input 
                required 
                type="text" 
                value={znacka} 
                onChange={e => setZnacka(e.target.value)} 
                onBlur={() => autoFixField(znacka, setZnacka)}
                placeholder="Značka"
                className="w-full px-4 py-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)]" 
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">Model</label>
              <input 
                type="text" 
                value={model} 
                onChange={e => setModel(e.target.value)} 
                onBlur={() => autoFixField(model, setModel)}
                placeholder="Model"
                className="w-full px-4 py-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)]" 
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">Kalibr</label>
              <input type="text" value={kalibr} onChange={e => setKalibr(e.target.value)} className="w-full px-4 py-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)]" placeholder="Kalibr" />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">Pouzdro</label>
              <select 
                value={isCustomMaterial ? 'Jiny' : material} 
                onChange={e => {
                  if (e.target.value === 'Jiny') {
                    setIsCustomMaterial(true);
                    setMaterial('');
                  } else {
                    setIsCustomMaterial(false);
                    setMaterial(e.target.value);
                  }
                }} 
                className="w-full px-3 py-2 sm:py-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs sm:text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] cursor-pointer"
              >
                <option value="">Materiál pouzdra...</option>
                {CASE_MATERIALS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                <option value="Jiny">Jiný materiál...</option>
              </select>
              {isCustomMaterial && (
                <input
                  type="text"
                  value={material}
                  onChange={e => setMaterial(e.target.value)}
                  onBlur={() => autoFixField(material, setMaterial)}
                  placeholder="Materiál pouzdra"
                  className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-mono animate-in fade-in"
                  autoFocus
                />
              )}
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)] mb-2">{typZakazky === 'Oprava' ? 'Odhad ceny opravy (Kč)' : 'Prodejní cena (Kč)'}</label>
              <input type="number" value={cenaOdhad} onChange={e => setCenaOdhad(e.target.value)} className="w-full px-4 py-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)]" />
            </div>
            
            {typZakazky === 'Oprava' && (
              <div className="md:col-span-2 lg:col-span-3 space-y-2">
                <label className="block text-[10px] font-semibold uppercase tracking-[0.15em] text-[var(--text-faint)]">
                  Chybějící součástky
                </label>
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
                    className="flex-1 px-4 py-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={handleAddDil}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
                    title="Přidat součástku"
                  >
                    <Plus className="w-4 h-4" />
                    <span className="uppercase tracking-wider">Přidat</span>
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
                  <p className="text-[10px] text-[var(--text-faint)] uppercase tracking-wider">
                    Žádné chybějící součástky.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        {typZakazky === 'Oprava' && (
          <>
            <section className="space-y-3 sm:space-y-4 animate-in fade-in">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)]">
                  Vstupní audit
                </h2>
                <span className="text-[9px] text-[var(--text-faint)] font-mono uppercase">
                  {Object.values(audit).filter(Boolean).length + customAudit.filter(c => c.checked).length} vybráno
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-2.5">
                <CustomToggle label="Vlásečnice" checked={audit.vlasecnice} onChange={v => setAudit({...audit, vlasecnice: v})} />
                <CustomToggle label="Hluboké Vrypy" checked={audit.vrypy} onChange={v => setAudit({...audit, vrypy: v})} />
                <CustomToggle label="Poškozený Číselník" checked={audit.cifernik} onChange={v => setAudit({...audit, cifernik: v})} />
                <CustomToggle label="Poškozené Sklo" checked={audit.sklo} onChange={v => setAudit({...audit, sklo: v})} />
                <CustomToggle label="Chybějící Lumi" checked={audit.lumi} onChange={v => setAudit({...audit, lumi: v})} />
                {customAudit.map(item => (
                  <CustomToggle
                    key={item.id}
                    label={item.label}
                    checked={item.checked}
                    onChange={val => setCustomAudit(prev => prev.map(c => c.id === item.id ? { ...c, checked: val } : c))}
                    onDelete={() => setCustomAudit(prev => prev.filter(c => c.id !== item.id))}
                  />
                ))}
              </div>

              {/* Add custom audit input */}
              <div className="flex gap-2 items-center pt-1">
                <input
                  type="text"
                  value={newCustomAuditText}
                  onChange={e => setNewCustomAuditText(e.target.value)}
                  onBlur={() => autoFixField(newCustomAuditText, setNewCustomAuditText)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCustomAudit(); } }}
                  placeholder="+ Přidat stav / vadu..."
                  className="flex-1 px-3 py-1.5 h-8 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] placeholder-[var(--text-faint)] focus:outline-none focus:border-blue-500 rounded-sm font-mono"
                />
                <button
                  type="button"
                  onClick={handleAddCustomAudit}
                  className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] uppercase font-medium tracking-wider flex items-center gap-1 rounded-sm shadow-sm transition-colors flex-shrink-0 touch-manipulation"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Přidat</span>
                </button>
              </div>
            </section>

            <section className="space-y-3 sm:space-y-4 animate-in fade-in">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2">
                <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)]">
                  Příslušenství
                </h2>
                <span className="text-[9px] text-[var(--text-faint)] font-mono uppercase">
                  {Object.values(prisl).filter(Boolean).length + customPrisl.filter(c => c.checked).length} vybráno
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-2.5">
                <CustomToggle label="Kovový Tah" checked={prisl.tah} onChange={v => setPrisl({...prisl, tah: v})} />
                <CustomToggle label="Kožený Řemen" checked={prisl.kuze} onChange={v => setPrisl({...prisl, kuze: v})} />
                <CustomToggle label="Pryžový Řemen" checked={prisl.pryz} onChange={v => setPrisl({...prisl, pryz: v})} />
                <CustomToggle label="Spona" checked={prisl.spona} onChange={v => setPrisl({...prisl, spona: v})} />
                <CustomToggle label="Box" checked={prisl.box} onChange={v => setPrisl({...prisl, box: v})} />
                <CustomToggle label="Dokumentace" checked={prisl.papiry} onChange={v => setPrisl({...prisl, papiry: v})} />
                <CustomToggle label="Pouze Hodinky" checked={prisl.nic} onChange={v => setPrisl({...prisl, nic: v})} />
                {customPrisl.map(item => (
                  <CustomToggle
                    key={item.id}
                    label={item.label}
                    checked={item.checked}
                    onChange={val => setCustomPrisl(prev => prev.map(c => c.id === item.id ? { ...c, checked: val } : c))}
                    onDelete={() => setCustomPrisl(prev => prev.filter(c => c.id !== item.id))}
                  />
                ))}
              </div>

              {/* Add custom accessory input */}
              <div className="flex gap-2 items-center pt-1">
                <input
                  type="text"
                  value={newCustomPrislText}
                  onChange={e => setNewCustomPrislText(e.target.value)}
                  onBlur={() => autoFixField(newCustomPrislText, setNewCustomPrislText)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCustomPrisl(); } }}
                  placeholder="+ Přidat příslušenství..."
                  className="flex-1 px-3 py-1.5 h-8 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] placeholder-[var(--text-faint)] focus:outline-none focus:border-blue-500 rounded-sm font-mono"
                />
                <button
                  type="button"
                  onClick={handleAddCustomPrisl}
                  className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] uppercase font-medium tracking-wider flex items-center gap-1 rounded-sm shadow-sm transition-colors flex-shrink-0 touch-manipulation"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Přidat</span>
                </button>
              </div>
            </section>
          </>
        )}
      </form>
    </div>
  );
}
