/**
 * Texty o hodinkách v pěkné češtině všude, kam jdou ven: sledování (/track), servisní záznam, tiskový protokol,
 * popisky postů (IG reel/karusel), titulek karuselu a reelu, eBay, Aukro, web katalog a fakta pro AI inzeráty.
 *
 * Hodinář píše rychle („damsky naramkovy", „vycisteny strojek", jméno „Ada"). Gemini to jednou přepíše:
 * diakritika, velká písmena, gramatika, oslovení v 5. pádě („Dobrý den, Ado"). Výsledek se ukládá zvlášť
 * do Zakazka.texty_ai (JSON) — originál zůstává beze změny, Hub dál ukazuje to, co hodinář zapsal.
 *
 * Zásady:
 *  - nic se nedomýšlí: AI smí jen opravit pravopis/tvar, ne přidat fakt; podezřelé změny se zahodí,
 *  - šetří free tier Gemini: jen když se zdroj změnil (hash polí; oslovení má vlastní hash jména),
 *    po uložení s odkladem 20 s (víc uložení za sebou = jeden dotaz) a plánovač dohání max. 3 za běh,
 *  - nikdy neblokuje: když Gemini nejde, zákazník vidí originál a zkusí se to později.
 */
import { createHash } from 'node:crypto';
import prisma from '@/lib/prisma';
import { GeminiQuotaError, isOfflineOnly, queryGemini } from '@/lib/llm';

export const INTERNAL_CUSTOMER = 'Interní Flip';

/** Pole zakázky, která se zákazníkovi ukazují jako text. */
const FIELDS = ['znacka', 'model', 'kalibr', 'material_pouzdra', 'diagnostika', 'chybejici_dily', 'audit_jine', 'prisl_jine'] as const;
type Field = (typeof FIELDS)[number];

export interface CustomerTexts {
  /** hash polí zakázky — při změně se texty přepíšou znovu */
  zdroj: string;
  /** hash jména zákazníka — oslovení platí jen pro to jméno */
  zdrojJmeno?: string;
  /** oslovení v 5. pádě („Ado", „Mirku"); '' když jméno není osobní jméno (např. „martasova maminka") */
  osloveni: string;
  pole: Partial<Record<Field, string>>;
  kdy: string;
}

type Source = { zakaznik?: { jmeno: string } | null } & Partial<Record<Field, string | null>>;

// Pole a jméno mají oddělené hashe: většina míst (posty, eBay…) načítá zakázku bez zákazníka.
const h = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const sourceHash = (o: Source) => h(FIELDS.map(f => (o[f] ?? '').trim()));
const nameHash = (name: string) => h(name.trim());

export function readTexts(raw: string | null | undefined): CustomerTexts | null {
  if (!raw) return null;
  try { const t = JSON.parse(raw); return t && typeof t === 'object' && t.pole ? t as CustomerTexts : null; } catch { return null; }
}

/** Platné (ne zastaralé) texty polí zakázky, nebo null. */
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
  const t = readTexts(o.texty_ai);
  if (t && t.zdrojJmeno === nameHash(name)) return t.osloveni || null;
  return name.split(/\s+/)[0] || null;
}

/** Oslovení od AI pro protokol: string ('' = bez jména), nebo undefined, když pro toto jméno žádné není. */
export function aiVocative(o: Source & { texty_ai?: string | null }): string | undefined {
  const name = o.zakaznik?.jmeno?.trim();
  const t = readTexts(o.texty_ai);
  return name && t && t.zdrojJmeno === nameHash(name) ? t.osloveni : undefined;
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
- diagnostika: co se na hodinkách dělalo. Každý řádek oprav zvlášť a ZACHOVEJ rozdělení na řádky (\\n) — každá práce na svém řádku, velké písmeno na začátku, bez tečky na konci (např. „vycisteny strojek\\nserizene" → „Vyčištěný strojek\\nSeřízeno"). Bez nového obsahu.
- osloveni: 5. pád (vokativ) KŘESTNÍHO jména zákazníka pro větu „Dobrý den, …" (Ada → Ado, Mirek → Mirku, Darja → Darjo, Jan Novák → Jane). Pokud zapsané jméno není osobní jméno (přezdívka typu „martasova maminka", firma, poznámka), vrať prázdný řetězec.
Zákazník: ${JSON.stringify(name || '')}
Pole: ${JSON.stringify(fields)}
Vrať JSON {"osloveni": "...", "pole": {stejné klíče jako vstup}}.`;

export async function polishOrder(orderId: number, opts: { force?: boolean } = {}): Promise<'ok' | 'aktualni' | 'preskoceno' | 'chyba'> {
  const o = await prisma.zakazka.findUnique({ where: { id: orderId }, include: { zakaznik: { select: { jmeno: true } } } });
  // Režim „jen lokálně“ platí i pro texty zákazníka: jméno a popis zakázky neopustí počítač.
  if (!o || await isOfflineOnly()) return 'preskoceno';
  // Interní flip nemá zákazníka — oslovení se neřeší, texty ano (jdou na web, eBay, Aukro a do postů).
  const name = o.zakaznik && o.zakaznik.jmeno !== INTERNAL_CUSTOMER ? o.zakaznik.jmeno : '';
  const zdroj = sourceHash(o), zdrojJmeno = nameHash(name);
  const prev = readTexts(o.texty_ai);
  if (!opts.force && prev?.zdroj === zdroj && prev.zdrojJmeno === zdrojJmeno) return 'aktualni';

  const fields: Partial<Record<Field, string>> = {};
  for (const f of FIELDS) { const v = (o[f] ?? '').trim(); if (v) fields[f] = v; }
  try {
    const raw = await queryGemini(PROMPT(name, fields), { jsonFormat: true, temperature: 0.1, maxOutputTokens: 1024, timeoutMs: 20_000 });
    const res = JSON.parse(raw) as { osloveni?: unknown; pole?: Record<string, unknown> };
    const pole: Partial<Record<Field, string>> = {};
    for (const f of Object.keys(fields) as Field[]) {
      const ok = acceptField(fields[f]!, res.pole?.[f]);
      if (ok) pole[f] = ok;
      else if (res.pole?.[f] !== undefined && res.pole[f] !== fields[f]) console.warn(`[Texty] #${orderId} ${f}: návrh AI zahozen (moc se liší od originálu)`);
    }
    const texts: CustomerTexts = { zdroj, zdrojJmeno, osloveni: name ? acceptVocative(name, res.osloveni) : '', pole, kdy: new Date().toISOString() };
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
  if (await isOfflineOnly()) return 0;
  const rows = await prisma.zakazka.findMany({ include: { zakaznik: { select: { jmeno: true } } }, orderBy: { id: 'desc' } });
  let done = 0, failed = 0;
  for (const o of rows) {
    if (done >= limit) break;
    const t = readTexts(o.texty_ai);
    const name = o.zakaznik && o.zakaznik.jmeno !== INTERNAL_CUSTOMER ? o.zakaznik.jmeno : '';
    if (t?.zdroj === sourceHash(o) && t.zdrojJmeno === nameHash(name)) continue;
    const r = await polishOrder(o.id);
    // Vadná odpověď u jedné zakázky nesmí zastavit ostatní; dvě chyby = Gemini nejde, zkusí se příště.
    if (r === 'chyba' && ++failed >= 2) break;
    if (r === 'ok') done++;
  }
  return done;
}
