/**
 * Inzerát na Aukro „ke zkopírování" (Aukro nemá veřejné API pro prodejce).
 *
 * Zásady:
 *  - Vše jen z dat zakázky a z měření na vibrografu. Co v zakázce není, se nevypíše (a u parametrů
 *    se ukáže „doplňte"), nic se nedomýšlí.
 *  - Název do 70 znaků (limit Aukra, ověřeno v nápovědě Aukra 11/2026; doporučeno ~50),
 *    nejdůležitější slova (značka, model) na začátku, bez emoji a speciálních znaků.
 *  - Parametry ve struktuře filtru Aukra u kategorie Hodinky (stav zboží, strojek, značka,
 *    materiál řemínku, barva ciferníku, vodotěsnost) — hodnoty z jejich číselníku, kde to jde.
 *  - Bez fotek nebo ceny se inzerát nepřipraví (ready=false + seznam, co chybí).
 */
import type { Dil, Fotka, Zakazka, ZakazkaDil } from '@/generated/prisma/client';
import { accessoriesOf, diagnosticLines } from '@/lib/orderFacts';
import { parseTimegrapher } from '@/lib/protocol';
import { withCustomerTexts } from '@/lib/customerTexts';

export const AUKRO_TITLE_MAX = 70;

export type AukroOrder = Zakazka & { fotky: Fotka[]; dily?: (ZakazkaDil & { dil: Dil | null })[] };

export type AukroParam = { label: string; value: string; note?: string };
export type AukroListing = {
  ready: boolean;
  missing: string[];
  title: string;
  category: string;
  params: AukroParam[];
  price: number | null;
  description: string;
  photos: { id: number; url: string; name: string }[];
};

/** Strojek podle Aukra. Jen z výslovných slov v zakázce; vibrograf = mechanický strojek (měří krok). */
export function movementOf(o: Zakazka): { aukro: string; mechanical: boolean } {
  const text = [o.kalibr, o.model, o.diagnostika, o.eshop_popis_cs, o.eshop_kondice_cs].filter(Boolean).join(' ').toLowerCase();
  if (/quartz|křemen|baterie|bateriov/.test(text) && !/automat|ruční nátah|manuál/.test(text)) return { aukro: 'Quartz - bateriový', mechanical: false };
  if (/automat|samonatah|self-?winding|rotor/.test(text)) return { aukro: 'Mechanický - automatický', mechanical: true };
  if (/ruční nátah|ručním nátahem|manual wind|hand-?wound|natahovací/.test(text)) return { aukro: 'Mechanický - ruční nátah', mechanical: true };
  const measured = parseTimegrapher(o.timegrapher_out).length > 0 || parseTimegrapher(o.timegrapher_in).length > 0;
  return { aukro: '', mechanical: measured };
}

const clean = (s: string | null | undefined) => (s || '').replace(/[\u{1F000}-\u{1FFFF}☀-➿]/gu, '').replace(/\s+/g, ' ').trim();

/** Skládá název z dílů v pořadí důležitosti; přidá další díl, jen když se vejde do limitu. */
export function buildTitle(o: Zakazka, mechanical: boolean, serviced: boolean): string {
  const brand = clean(o.znacka);
  const model = clean(o.model);
  const head = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  const cal = clean(o.kalibr);
  const extras = [
    mechanical ? 'mechanické hodinky' : 'hodinky',
    cal ? `kalibr ${cal.replace(/^(kal(ibr)?\.?\s*)/i, '')}` : '',
    serviced ? 'po servisu' : '',
  ].filter(Boolean);
  let title = head.slice(0, AUKRO_TITLE_MAX);
  for (const [i, part] of extras.entries()) {
    const next = `${title}${i === 0 ? ' - ' : ', '}${part}`;
    if (next.length <= AUKRO_TITLE_MAX) title = next;
  }
  return title;
}

const fmt = (n: number, digits: number) => n.toFixed(digits).replace('.', ',').replace('-', '−');

/** Shrnutí výstupního měření (jen naměřené veličiny). */
export function timegrapherSummary(o: Zakazka): string {
  const rs = parseTimegrapher(o.timegrapher_out);
  if (!rs.length) return '';
  const vals = (k: 'd' | 'a' | 'b') => rs.map(r => r[k]).filter((v): v is number => v !== null);
  const d = vals('d'), a = vals('a'), b = vals('b');
  const range = (v: number[], digits: number, signed: boolean) => {
    const f = (x: number) => (signed && x > 0 ? '+' : '') + fmt(x, digits);
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? f(lo) : `${f(lo)} až ${f(hi)}`;
  };
  const parts = [
    d.length ? `chod ${range(d, 1, true)} s/den` : '',
    a.length ? `amplituda ${range(a.map(Math.round), 0, false)}°` : '',
    b.length ? `chyba úderu ${range(b, 1, false)} ms` : '',
  ].filter(Boolean);
  if (!parts.length) return '';
  return `Měřeno na vibrografu po servisu (${rs.length} ${rs.length === 1 ? 'poloha' : rs.length < 5 ? 'polohy' : 'poloh'}): ${parts.join(', ')}.`;
}

function strapMaterial(o: Zakazka): AukroParam {
  const opts = [o.prisl_tah && 'Kov', o.prisl_kuze && 'Kůže', o.prisl_pryz && 'Pryž'].filter(Boolean) as string[];
  if (opts.length === 1) return { label: 'Materiál řemínku', value: opts[0], note: opts[0] === 'Pryž' ? 'na Aukru vyberte nejbližší (Plast / Jiný)' : undefined };
  if (opts.length > 1) return { label: 'Materiál řemínku', value: opts.join(' + '), note: 'vyberte jeden' };
  return { label: 'Materiál řemínku', value: '', note: o.prisl_nic ? 'hodinky bez řemínku — nevyplňujte' : 'doplňte' };
}

const photoName = (o: Zakazka, idx: number, url: string) => {
  const slug = `${o.znacka} ${o.model || ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'hodinky';
  const ext = (url.match(/\.(jpe?g|png|webp|heic)$/i)?.[1] || 'jpg').toLowerCase();
  return `${String(idx + 1).padStart(2, '0')}_${slug}.${ext}`;
};

export function buildAukroListing(raw: AukroOrder): AukroListing {
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  const o = withCustomerTexts(raw);
  const mv = movementOf(o);
  const works = [...diagnosticLines(o.diagnostika), ...(o.dily || []).map(d => d.dil?.nazev).filter(Boolean).map(n => `výměna: ${n}`)];
  const tg = timegrapherSummary(o);
  const serviced = works.length > 0 || !!tg;
  const accessories = accessoriesOf(o);
  const photos = [...o.fotky]
    .sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id)
    .map((f, i) => ({ id: f.id, url: f.url_cesta, name: photoName(o, i, f.url_cesta) }));
  const price = o.cena_odhad && o.cena_odhad > 0 ? Math.round(o.cena_odhad) : null;

  const missing: string[] = [];
  if (!photos.length) missing.push('fotky (nahrajte aspoň jednu)');
  if (!price) missing.push('prodejní cena (Finance → Odhad / prodejní cena)');
  if (!clean(o.znacka)) missing.push('značka');

  const title = buildTitle(o, mv.mechanical, serviced);
  const watchName = `${clean(o.znacka)} ${clean(o.model)}`.trim();

  const spec = [
    ['Značka', clean(o.znacka)],
    ['Model', clean(o.model)],
    ['Kalibr', clean(o.kalibr)],
    ['Strojek', mv.aukro.replace('Mechanický - ', 'mechanický, ')],
    ['Materiál pouzdra', clean(o.material_pouzdra)],
    ['Ciferník', clean(o.eshop_cifernik_cs)],
    ['Velikost', clean(o.eshop_velikost)],
  ].filter(([, v]) => v);

  const description = [
    watchName,
    clean(o.eshop_popis_cs) ? `\n${o.eshop_popis_cs!.trim()}` : '',
    spec.length ? `\nParametry:\n${spec.map(([k, v]) => `• ${k}: ${v}`).join('\n')}` : '',
    clean(o.eshop_kondice_cs) ? `\nStav: ${o.eshop_kondice_cs!.trim()}` : '',
    works.length ? `\nProvedený servis:\n${works.map(w => `• ${w.charAt(0).toUpperCase()}${w.slice(1)}`).join('\n')}` : '',
    tg ? `\n${tg}` : '',
    accessories.length ? `\nPříslušenství: ${accessories.join(', ')}.` : o.prisl_nic ? '\nPříslušenství: pouze hodinky.' : '',
    `\n${serviced ? 'Servis proveden v hodinářském ateliéru Aurivon. ' : ''}Vodotěsnost není zaručena.`,
  ].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const params: AukroParam[] = [
    { label: 'Stav zboží', value: serviced ? 'Použité' : '', note: serviced ? 'po servisu — servis je popsaný v textu' : 'doplňte' },
    { label: 'Strojek', value: mv.aukro, note: mv.aukro ? undefined : mv.mechanical ? 'mechanický — vyberte ruční nátah / automatický' : 'doplňte' },
    { label: 'Značka', value: clean(o.znacka), note: 'když ji Aukro nenabídne, zvolte Ostatní' },
    strapMaterial(o),
    { label: 'Barva ciferníku', value: clean(o.eshop_cifernik_cs), note: clean(o.eshop_cifernik_cs) ? undefined : 'doplňte' },
    { label: 'Vodotěsnost', value: 'Bez vodotěsnosti', note: 'netestováno — odpovídá textu v popisu' },
  ];

  return {
    ready: missing.length === 0,
    missing,
    title,
    category: 'Šperky a hodinky › Hodinky › Pánské hodinky',
    params,
    price,
    description,
    photos,
  };
}

/** Text „Kopírovat vše". */
export function listingAsText(l: AukroListing): string {
  return [
    `NÁZEV:\n${l.title}`,
    `KATEGORIE (návrh):\n${l.category}`,
    `CENA:\n${l.price ? `${l.price.toLocaleString('cs-CZ')} Kč` : '—'}`,
    `PARAMETRY:\n${l.params.filter(p => p.value).map(p => `${p.label}: ${p.value}`).join('\n')}`,
    `POPIS:\n${l.description}`,
  ].join('\n\n');
}
