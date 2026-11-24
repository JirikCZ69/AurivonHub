import { useState } from 'react';
import { Printer } from 'lucide-react';

/** Oficiální A4 protokol k tisku. Vpravo přepínač jazyka (CZ ↔ EN, pamatuje si poslední volbu), vlevo otevření. */
export function ProtocolButton({ orderId }: { orderId: number }) {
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
