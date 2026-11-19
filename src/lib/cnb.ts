/**
 * Kurz EUR→CZK z ČNB (denní kurz devizového trhu, zdarma, bez klíče).
 * Kurz pro daný den = poslední vyhlášený k tomu dni (víkend → pátek). Ukládá se do Nastavení,
 * takže každý den se ČNB volá nejvýš jednou.
 */
import { getSetting, setSetting } from '@/lib/settings';

const URL_BASE = 'https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/denni_kurz.txt';

/** Dnešní kurz v paměti na hodinu (ať ranní přehled nevolá ČNB při každém načtení). */
const memory = new Map<string, { rate: number; at: number }>();

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Rozparsuje řádek „EMU|euro|1|EUR|24,425" → 24.425 (za 1 EUR). */
export function parseCnbEur(text: string): number | null {
  for (const line of text.split(/\r?\n/)) {
    const p = line.split('|');
    if (p.length >= 5 && p[3] === 'EUR') {
      const amount = Number(p[2]);
      const rate = Number(p[4].replace(',', '.'));
      if (amount > 0 && rate > 0) return rate / amount;
    }
  }
  return null;
}

/** Kurz EUR→CZK k danému dni. Vyhodí chybu, když ČNB neodpoví (volající rozhodne, co dál). */
export async function eurRate(day: Date = new Date()): Promise<number> {
  const key = `cnb_eur_${ymd(day)}`;
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.rate;
  const cached = Number(await getSetting(key, ''));
  if (cached > 0) return cached;
  const date = `${String(day.getDate()).padStart(2, '0')}.${String(day.getMonth() + 1).padStart(2, '0')}.${day.getFullYear()}`;
  const res = await fetch(`${URL_BASE}?date=${date}`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
  if (!res.ok) throw new Error(`ČNB HTTP ${res.status}`);
  const rate = parseCnbEur(await res.text());
  if (!rate) throw new Error('ČNB: kurz EUR v odpovědi chybí');
  // Dnešní kurz se během dne může vyhlásit (14:30) — ukládáme jen minulé dny, dnešek vždy znovu.
  if (ymd(day) !== ymd(new Date())) await setSetting(key, String(rate));
  memory.set(key, { rate, at: Date.now() });
  return rate;
}
