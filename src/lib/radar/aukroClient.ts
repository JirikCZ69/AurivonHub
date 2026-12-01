/**
 * Watch Radar — čtení Aukra přes jeho webové rozhraní (stejné, jaké používá aukro.cz v prohlížeči).
 * Aukro nemá veřejné API pro kupující; tohle není oficiální, proto:
 *  - jemné tempo: mezi dotazy aspoň ~2,5 s (+ náhodný rozptyl), jeden dotaz naráz,
 *  - poctivá identifikace (User-Agent AurivonRadar), žádné obcházení ochran, žádné přihlášení,
 *  - každá chyba Aukra = AukroUnavailable → radar napíše „Aukro nedostupné" a zbytek Hubu běží dál.
 * Ověřeno 2026-12-01: výpis POST /backend-web/api/offers/searchItemsCommon (až 200 na stránku),
 * detail GET /backend-web/api/offers/{id}/offerDetail (i u nabídek skončených před měsíci: stav, prodané kusy, cena).
 */
import type { AukroDetail, AukroSearchItem, AukroSekce } from '@/lib/radar/normalize';

const BASE = 'https://aukro.cz/backend-web/api/offers';
const UA = 'AurivonRadar/1.0 (soukromy nastroj hodinarske dilny)';
const MIN_GAP_MS = 2500;
const TIMEOUT_MS = 25_000;

export class AukroUnavailable extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = 'AukroUnavailable'; }
}

/** Co se z Aukra čte: výpis „Hodinky" (jen použité / opravené / zánovní / poškozené / nefunkční) a starožitné náramkové hodinky. */
export const AUKRO_SECTIONS: Record<AukroSekce, { subbrand: string; body: Record<string, unknown> }> = {
  hodinky: { subbrand: 'BAZAAR', body: { categorySeoUrl: 'hodinky', filter: [{ attributeId: 48, value: ['2', '4', '5', '6', '14'] }] } },
  starozitne: { subbrand: 'ANTIQUE', body: { categorySeoUrl: 'starozitne-naramkove-hodinky', subbrandExclusive: true } },
};

const g = globalThis as unknown as { __aurivonAukroGate?: { last: number; chain: Promise<void> } };

/** Fronta: dotazy na Aukro jdou za sebou s odstupem (i když je zavolá víc míst naráz). */
function throttle(): Promise<void> {
  const gate = (g.__aurivonAukroGate ??= { last: 0, chain: Promise.resolve() });
  const next = gate.chain.then(async () => {
    const wait = gate.last + MIN_GAP_MS + Math.random() * 1500 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    gate.last = Date.now();
  });
  gate.chain = next.catch(() => {});
  return next;
}

async function call<T>(url: string, init: RequestInit, subbrand: string, allow404 = false): Promise<T | null> {
  await throttle();
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'cs-CZ', 'X-Accept-Subbrand': subbrand, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (e) {
    throw new AukroUnavailable(`Aukro neodpovídá (${e instanceof Error && e.name === 'TimeoutError' ? 'vypršel čas' : 'síť'})`);
  }
  if (allow404 && (res.status === 404 || res.status === 410)) return null;
  if (!res.ok) throw new AukroUnavailable(`Aukro vrátilo chybu ${res.status}`, res.status);
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('json')) throw new AukroUnavailable('Aukro vrátilo neočekávanou odpověď (změnilo se rozhraní?)', res.status);
  try { return (await res.json()) as T; } catch { throw new AukroUnavailable('Aukro vrátilo nečitelná data', res.status); }
}

export type AukroPage = { items: AukroSearchItem[]; page: number; totalPages: number; totalElements: number };

export async function aukroSearchPage(sekce: AukroSekce, page: number, size = 200): Promise<AukroPage> {
  const s = AUKRO_SECTIONS[sekce];
  const data = await call<{ content?: AukroSearchItem[]; page?: { number?: number; totalPages?: number; totalElements?: number }; redirectUrl?: string }>(
    `${BASE}/searchItemsCommon?page=${page}&size=${size}`, { method: 'POST', body: JSON.stringify(s.body) }, s.subbrand);
  if (!data || !Array.isArray(data.content) || !data.page) {
    throw new AukroUnavailable(data?.redirectUrl ? 'Aukro přesměrovalo výpis (změnila se kategorie?)' : 'Výpis Aukra nemá očekávaný tvar');
  }
  return { items: data.content, page: data.page.number ?? page, totalPages: data.page.totalPages ?? 0, totalElements: data.page.totalElements ?? 0 };
}

/** Detail nabídky; null = nabídka u Aukra neexistuje (smazaná). */
export async function aukroDetail(id: string, sekce: AukroSekce): Promise<AukroDetail | null> {
  if (!/^\d{5,15}$/.test(id)) throw new Error('Neplatné číslo nabídky Aukra');
  const d = await call<AukroDetail>(`${BASE}/${id}/offerDetail?pageType=DETAIL&requestedFor=DETAIL`, { method: 'GET' }, AUKRO_SECTIONS[sekce].subbrand, true);
  if (d && typeof d !== 'object') throw new AukroUnavailable('Detail Aukra nemá očekávaný tvar');
  return d;
}
