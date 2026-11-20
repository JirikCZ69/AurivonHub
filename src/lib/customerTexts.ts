/**
 * Texty pro zákazníka v pěkné češtině — sledování (/track), servisní záznam a tiskový protokol.
 *
 * Hodinář píše rychle („damsky naramkovy", „vycisteny strojek", jméno „Ada"). Gemini to jednou přepíše:
 * diakritika, velká písmena, gramatika, oslovení v 5. pádě („Dobrý den, Ado"). Výsledek se ukládá zvlášť
 * do Zakazka.texty_ai (JSON) — originál zůstává beze změny, Hub dál ukazuje to, co hodinář zapsal.
 *
 * Zásady:
 *  - nic se nedomýšlí: AI smí jen opravit pravopis/tvar, ne přidat fakt; podezřelé změny se zahodí,
 *  - šetří free tier Gemini: jen zákaznické zakázky (ne „Interní Flip"), jen když se zdroj změnil (hash),
 *    po uložení s odkladem 20 s (víc uložení za sebou = jeden dotaz) a plánovač dohání max. 3 za běh,
 *  - nikdy neblokuje: když Gemini nejde, zákazník vidí originál a zkusí se to později.
 */
import { createHash } from 'node:crypto';
import prisma from '@/lib/prisma';
import { geminiConfigured, GeminiQuotaError, queryGemini } from '@/lib/llm';

export const INTERNAL_CUSTOMER = 'Interní Flip';

/** Pole zakázky, která se zákazníkovi ukazují jako text. */
const FIELDS = ['znacka', 'model', 'kalibr', 'material_pouzdra', 'diagnostika', 'chybejici_dily', 'audit_jine', 'prisl_jine'] as const;
type Field = (typeof FIELDS)[number];

export interface CustomerTexts {
  /** hash zdroje — při změně jména nebo polí se texty přepíšou znovu */
  zdroj: string;
  /** oslovení v 5. pádě („Ado", „Mirku"); '' když jméno není osobní jméno (např. „martasova maminka") */
  osloveni: string;
  pole: Partial<Record<Field, string>>;
  kdy: string;
}

type Source = { zakaznik?: { jmeno: string } | null } & Partial<Record<Field, string | null>>;

function sourceHash(o: Source): string {
  const payload = JSON.stringify([o.zakaznik?.jmeno ?? '', ...FIELDS.map(f => (o[f] ?? '').trim())]);
  return createHash('sha1').update(payload).digest('hex').slice(0, 16);
}

export function readTexts(raw: string | null | undefined): CustomerTexts | null {
  if (!raw) return null;
  try { const t = JSON.parse(raw); return t && typeof t === 'object' && t.pole ? t as CustomerTexts : null; } catch { return null; }
}

/** Platné (ne zastaralé) texty k zakázce, nebo null. */
export function currentTexts(o: Source & { texty_ai?: string | null }): CustomerTexts | null {
  const t = readTexts(o.texty_ai);
  return t && t.zdroj === sourceHash(o) ? t : null;
}

/**
 * Zakázka s opravenými texty (kopie). Pole bez opravy zůstávají původní.
 * Použití: protokol, servisní záznam a sledování — nikdy ne pro ukládání.
 */
export function withCustomerTexts<T extends Source & { texty_ai?: string | null }>(o: T): T {
  const t = currentTexts(o);
  if (!t) return o;
  const out = { ...o } as T;
  for (const f of FIELDS) {
    const v = t.pole[f];
    if (v && (o[f] ?? '').trim()) (out as Record<string, unknown>)[f] = v;
  }
  return out;
}

/** Oslovení pro „Dobrý den, …": AI tvar, jinak křestní jméno tak, jak je zapsané. */
export function greetingName(o: Source & { texty_ai?: string | null }): string | null {
  const name = o.zakaznik?.jmeno?.trim();
  if (!name || name === INTERNAL_CUSTOMER) return null;
  const t = currentTexts(o);
  if (t) return t.osloveni || null;
  return name.split(/\s+/)[0] || null;
}

// ---------------------------------------------------------------- kontrola, že AI jen opravila tvar

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Podobnost bez diakritiky 0–1. Oprava „damsky naramkovy" → „Dámské náramkové" projde, nový obsah ne. */
function similar(a: string, b: string): number {
  const x = fold(a), y = fold(b);
  if (!x && !y) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

/** Čísla (kalibr 68.4, 18000…) musí zůstat stejná. */
const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map(n => n.replace(',', '.')).sort().join('|');

function acceptField(orig: string, fixed: unknown): string | null {
  if (typeof fixed !== 'string') return null;
  const v = fixed.trim();
  if (!v || v === orig) return null;
  if (numbers(v) !== numbers(orig)) return null;
  // Delší texty (diagnostika) smí AI učesat do vět — tolerance volnější, ale ne nový obsah.
  const min = orig.length > 40 ? 0.6 : 0.5;
  if (similar(orig, v) < min) return null;
  if (v.length > orig.length * 1.6 + 25) return null;
  return v;
}

function acceptVocative(name: string, voc: unknown): string {
  if (typeof voc !== 'string') return '';
  const v = voc.trim();
  if (!v || v.split(/\s+/).length > 3) return '';
  // Oslovení musí vycházet ze zapsaného jména (Ada → Ado, Mirek → Mirku), ne být nové jméno.
  const first = fold(v).split(' ')[0];
  const ok = fold(name).split(' ').some(w => w.length >= 2 && first.length >= 2 && (w.slice(0, 2) === first.slice(0, 2)));
  return ok ? v : '';
}

// ---------------------------------------------------------------- AI

const PROMPT = (name: string, fields: Partial<Record<Field, string>>) => `Jsi korektor češtiny pro hodinářskou dílnu. Hodinář rychle zapsal údaje o zakázce, často bez diakritiky a malými písmeny.
Úkol: oprav JEN pravopis, diakritiku, velká písmena a gramatiku, aby to bylo hezky česky pro zákazníka. NIC nepřidávej, nevymýšlej ani nevynechávej — žádná nová fakta, čísla ani přívlastky. Čísla a značky nech přesně.
- znacka/model: název hodinek (např. „damsky naramkovy" → „Dámské náramkové", „prim" → „Prim", „king seiko" → „King Seiko"). Obchodní názvy nepřekládej.
- material_pouzdra, chybejici_dily, audit_jine, prisl_jine: krátké výrazy, jen oprava (např. „sklicko, cifernik" → „sklíčko, číselník").
- diagnostika: co se na hodinkách dělalo; spoj řádky do krátkých vět se správnou diakritikou (např. „vycisteny strojek\\nserizene" → „Vyčištěný strojek. Seřízeno."). Bez nového obsahu.
- osloveni: 5. pád (vokativ) KŘESTNÍHO jména zákazníka pro větu „Dobrý den, …" (Ada → Ado, Mirek → Mirku, Darja → Darjo, Jan Novák → Jane). Pokud zapsané jméno není osobní jméno (přezdívka typu „martasova maminka", firma, poznámka), vrať prázdný řetězec.
Zákazník: ${JSON.stringify(name)}
Pole: ${JSON.stringify(fields)}
Vrať JSON {"osloveni": "...", "pole": {stejné klíče jako vstup}}.`;

export async function polishOrder(orderId: number, opts: { force?: boolean } = {}): Promise<'ok' | 'aktualni' | 'preskoceno' | 'chyba'> {
  const o = await prisma.zakazka.findUnique({ where: { id: orderId }, include: { zakaznik: { select: { jmeno: true } } } });
  if (!o || !o.zakaznik || o.zakaznik.jmeno === INTERNAL_CUSTOMER) return 'preskoceno';
  if (!geminiConfigured()) return 'preskoceno';
  const zdroj = sourceHash(o);
  if (!opts.force && readTexts(o.texty_ai)?.zdroj === zdroj) return 'aktualni';

  const fields: Partial<Record<Field, string>> = {};
  for (const f of FIELDS) { const v = (o[f] ?? '').trim(); if (v) fields[f] = v; }
  try {
    const raw = await queryGemini(PROMPT(o.zakaznik.jmeno, fields), { jsonFormat: true, temperature: 0.1, maxOutputTokens: 1024, timeoutMs: 20_000 });
    const res = JSON.parse(raw) as { osloveni?: unknown; pole?: Record<string, unknown> };
    const pole: Partial<Record<Field, string>> = {};
    for (const f of Object.keys(fields) as Field[]) {
      const ok = acceptField(fields[f]!, res.pole?.[f]);
      if (ok) pole[f] = ok;
      else if (res.pole?.[f] !== undefined && res.pole[f] !== fields[f]) console.warn(`[Texty] #${orderId} ${f}: návrh AI zahozen (moc se liší od originálu)`);
    }
    const texts: CustomerTexts = { zdroj, osloveni: acceptVocative(o.zakaznik.jmeno, res.osloveni), pole, kdy: new Date().toISOString() };
    await prisma.zakazka.update({ where: { id: orderId }, data: { texty_ai: JSON.stringify(texts) } });
    return 'ok';
  } catch (err) {
    console.warn(`[Texty] #${orderId}: ${err instanceof GeminiQuotaError ? 'limit Gemini' : err instanceof Error ? err.message : err} — zákazník zatím vidí originál`);
    return 'chyba';
  }
}

// Po uložení zakázky: odklad 20 s, aby víc uložení za sebou stálo jen jeden dotaz.
const pending = new Map<number, ReturnType<typeof setTimeout>>();
export function schedulePolish(orderId: number): void {
  clearTimeout(pending.get(orderId));
  const t = setTimeout(() => { pending.delete(orderId); polishOrder(orderId).catch(() => {}); }, 20_000);
  t.unref?.();
  pending.set(orderId, t);
}

/** Plánovač: dožene zastaralé texty (změněné jméno zákazníka, výpadek Gemini) — max. `limit` za běh. */
export async function polishStale(limit = 3): Promise<number> {
  if (!geminiConfigured()) return 0;
  const rows = await prisma.zakazka.findMany({
    where: { zakaznik: { jmeno: { not: INTERNAL_CUSTOMER } } },
    include: { zakaznik: { select: { jmeno: true } } },
    orderBy: { id: 'desc' },
  });
  let done = 0;
  for (const o of rows) {
    if (done >= limit) break;
    if (readTexts(o.texty_ai)?.zdroj === sourceHash(o)) continue;
    const r = await polishOrder(o.id);
    if (r === 'chyba') break; // Gemini nejde — zkusí se příště
    if (r === 'ok') done++;
  }
  return done;
}
