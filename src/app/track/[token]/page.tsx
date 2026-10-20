'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, ShieldCheck, Wrench, FileText, ArrowRight, Sparkles } from 'lucide-react';

export default function CustomerTrackPage({ params }: { params: Promise<{ token: string }> }) {
  const resolvedParams = use(params);
  const token = resolvedParams.token;

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let isMounted = true;
    fetch(`/api/track/${token}`)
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
  }, [token]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070b14] text-white flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 border-2 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mb-4" />
        <p className="text-xs uppercase tracking-[0.25em] text-zinc-400">Načítám stav hodinek...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#070b14] text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-red-950/40 border border-red-800/50 flex items-center justify-center mb-4 text-red-400">
          ✕
        </div>
        <h1 className="text-xl font-bold tracking-wider uppercase mb-2">Zakázka nenalezena</h1>
        <p className="text-xs text-zinc-400 max-w-sm mb-6">
          Zkontrolujte prosím správnost odkazu, který jste obdrželi přes WhatsApp nebo SMS zprávu.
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
    <div className="min-h-screen bg-[#070b14] text-zinc-100 flex flex-col selection:bg-amber-500/30">
      
      {/* Top Luxury Header */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/70 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-2xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.6)]" />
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
          <p className="text-xs text-zinc-400">
            Zákazník: <strong className="text-zinc-200 font-medium">{data.customerName}</strong>
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-6 pt-6 border-t border-zinc-800/80 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Kalibr</span>
              <span className="font-mono text-zinc-200">{data.caliber || 'Originální'}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Pouzdro</span>
              <span className="text-zinc-200">{data.caseMaterial || 'Ocel'}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-widest text-zinc-400 block mb-0.5">Výrobní číslo</span>
              <span className="font-mono text-zinc-200">{data.serialNumber || 'Neuvedeno'}</span>
            </div>
          </div>
        </div>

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
                      ? 'bg-amber-400 text-zinc-950 shadow-[0_0_8px_rgba(251,191,36,0.5)]' 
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

        {/* Timegrapher Performance Card (if available) */}
        {data.timegrapher && (
          <div className="p-6 bg-zinc-900/50 border border-zinc-800/80 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Mechanická kondice (Vibrograf)
              </h2>
              <span className="text-[10px] text-zinc-400 uppercase tracking-widest">
                Švýcarská norma
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Denní odchylka</span>
                <span className="font-mono text-base font-bold text-emerald-400">{data.timegrapher.rate} s/d</span>
              </div>
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Amplituda</span>
                <span className="font-mono text-base font-bold text-zinc-100">{data.timegrapher.amplitude}°</span>
              </div>
              <div className="p-3 bg-zinc-950/70 border border-zinc-800 rounded-xl text-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-400 block mb-1">Beat Error</span>
                <span className="font-mono text-base font-bold text-zinc-100">{data.timegrapher.beatError} ms</span>
              </div>
            </div>
            <p className="text-[10px] text-zinc-400 italic text-center">
              Měřeno na profesionálním Timegrapheru napříč testovacími polohami.
            </p>
          </div>
        )}

        {/* Service Protocol Download Banner */}
        {data.hasProtocol && (
          <div className="p-6 bg-gradient-to-r from-amber-950/30 to-zinc-900/60 border border-amber-500/30 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center sm:text-left">
              <p className="text-xs font-bold uppercase tracking-widest text-amber-300 flex items-center justify-center sm:justify-start gap-1.5">
                <FileText className="w-4 h-4" /> Oficiální Servisní Protokol
              </p>
              <p className="text-[11px] text-zinc-400">
                Kompletní výstupní protokol se všemi parametry je připraven ke stažení nebo tisku.
              </p>
            </div>
            
            <a
              href={data.protocolUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full sm:w-auto px-5 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs uppercase tracking-widest rounded-xl transition-colors shadow-[0_0_20px_rgba(251,191,36,0.3)] text-center flex items-center justify-center gap-2 whitespace-nowrap"
            >
              Zobrazit Protokol <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-900 py-6 text-center text-[10px] uppercase tracking-[0.2em] text-zinc-400">
        Aurivon Luxury Watch Atelier • Profesionální péče o hodinky
      </footer>

    </div>
  );
}
