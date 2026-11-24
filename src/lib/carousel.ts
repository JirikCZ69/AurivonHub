/**
 * Slidy carouselu (4:5, 1080×1350) — pipeline/carousel_builder.py:
 * ořez na hodinky, sjednocené barvy, jemný vzhled, text na první fotce, závěrečný slide Aurivon.
 *
 * Uloženo v MarketingAsset.kandidati_json:
 *   { photoIds: [...], options?: CarouselOptions, slides?: string[] (URL /uploads/…), slides_for?: "13,15,16,14", rendered_at? }
 * Slidy platí jen pro výběr fotek, ze kterého vznikly (slides_for) — po změně výběru se vyrobí znovu.
 * Publikace posílá na Instagram přesně tyhle slidy (co hodinář viděl, to jde ven).
 */
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import prisma from '@/lib/prisma';
import { withCustomerTexts } from '@/lib/customerTexts';
import { isCarouselPhoto } from '@/lib/carouselPhoto';

const execFileAsync = promisify(execFile);
const BUILDER = 'C:\\Aurivon\\pipeline\\carousel_builder.py';
const PUBLIC_DIR = path.join(process.cwd(), 'public');

export interface CarouselOptions { cover: boolean; title: string; subtitle: string; end: boolean }
export interface CarouselJson { photoIds?: number[]; options?: Partial<CarouselOptions>; slides?: string[]; slides_for?: string; rendered_at?: string }

export function parseCarouselJson(json: string | null | undefined): CarouselJson {
  try { const v = json ? JSON.parse(json) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

type OrderInfo = {
  znacka: string; model?: string | null; material_pouzdra?: string | null;
  kalibr?: string | null; timegrapher_out?: string | null; texty_ai?: string | null;
};

/** Denní odchylka po servisu z vibrografu (poloha ciferníkem nahoru, jinak první změřená), např. „+13". */
export function measuredRate(timegrapherOut: string | null | undefined): string | null {
  try {
    const t = JSON.parse(timegrapherOut || '{}') as Record<string, { d?: string }>;
    const raw = [t.DU?.d, ...Object.values(t).map(p => p?.d)].find(d => typeof d === 'string' && d.trim() !== '');
    const n = raw === undefined ? NaN : Number(String(raw).replace(',', '.').replace(/\s/g, ''));
    if (!Number.isFinite(n)) return null;
    return n === 0 ? '±0' : `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString('cs-CZ')}`;
  } catch { return null; }
}

/**
 * Druhý řádek na první fotce = to nejpodstatnější, co je o servisu doložené:
 * naměřená přesnost po servisu → jinak kalibr → jinak jen „Po servisu". Nic nevymyšleného.
 */
export function defaultSubtitle(order: OrderInfo): string {
  const rate = measuredRate(order.timegrapher_out);
  if (rate) return `Po servisu · přesnost ${rate} s/den`;
  const kalibr = order.kalibr?.trim();
  if (kalibr) return `Po servisu · kalibr ${kalibr.replace(/^kalibr\s+/i, '').replace(/^\p{Ll}/u, c => c.toUpperCase())}`;
  return 'Po servisu';
}

/** Dřívější výchozí řádek („Servis · pochromovaná mosaz") — u starších postů se nahradí novým. */
function legacySubtitle(order: OrderInfo, faze: string): string {
  const what = faze === 'FLIP' ? 'Po servisu' : 'Servis';
  const material = order.material_pouzdra?.trim().toLowerCase();
  return material ? `${what} · ${material}` : what;
}

export function defaultOptions(order: OrderInfo): CarouselOptions {
  const title = [order.znacka, order.model].filter(Boolean).join(' ').trim();
  return { cover: true, title, subtitle: defaultSubtitle(order), end: true };
}

export function effectiveOptions(cj: CarouselJson, raw: OrderInfo, faze: string): CarouselOptions {
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  const order = withCustomerTexts(raw);
  const d = defaultOptions(order);
  const o = cj.options ?? {};
  const customSubtitle = typeof o.subtitle === 'string' && o.subtitle !== legacySubtitle(order, faze);
  return {
    cover: typeof o.cover === 'boolean' ? o.cover : d.cover,
    title: typeof o.title === 'string' ? o.title.slice(0, 40) : d.title,
    subtitle: customSubtitle ? o.subtitle!.slice(0, 60) : d.subtitle,
    end: typeof o.end === 'boolean' ? o.end : d.end,
  };
}

/** Platné slidy pro aktuální výběr fotek, nebo null. */
export function currentSlides(cj: CarouselJson, photoIds: number[]): string[] | null {
  if (!cj.slides?.length || cj.slides_for !== photoIds.join(',')) return null;
  const ok = cj.slides.every(u => fs.existsSync(diskPath(u)));
  return ok ? cj.slides : null;
}

export const diskPath = (url: string) => path.join(PUBLIC_DIR, ...url.replace(/^[/\\]+/, '').split(/[/\\]/));

/**
 * Vyrobí slidy pro podklad (výběr fotek z kandidati_json, jinak všechny použitelné fotky zakázky).
 * options = změny nastavení (uloží se). Staré slidy podkladu smaže.
 */
export async function renderCarousel(assetId: number, options?: Partial<CarouselOptions>) {
  const asset = await prisma.marketingAsset.findUnique({
    where: { id: assetId },
    include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
  });
  if (!asset) throw new Error('Podklad nenalezen');
  if (asset.typ !== 'CAROUSEL') throw new Error('Slidy má jen carousel');
  if (['PUBLISHING', 'PUBLISHED'].includes(asset.stav)) throw new Error('Post už je na Instagramu — slidy se nemění.');

  const cj = parseCarouselJson(asset.kandidati_json);
  const usable = asset.zakazka.fotky.filter(isCarouselPhoto);
  const picked = (cj.photoIds?.length ? cj.photoIds.map(id => usable.find(f => f.id === id)) : usable.slice(0, 10))
    .filter((f): f is NonNullable<typeof f> => !!f);
  if (picked.length < 2) throw new Error('Carousel potřebuje aspoň 2 fotky (JPG, PNG, WebP).');

  const opts = effectiveOptions({ ...cj, options: { ...cj.options, ...options } }, asset.zakazka, asset.faze);
  const igDir = path.join(PUBLIC_DIR, 'uploads', 'orders', String(asset.zakazka_id), 'ig');
  const name = `carousel_${asset.id}_${Date.now()}`;
  const outDir = path.join(igDir, name);

  const args = [BUILDER, '--photos', ...picked.map(f => diskPath(f.url_cesta)), '--out', outDir];
  if (opts.cover && opts.title.trim()) args.push('--title', opts.title.trim(), '--subtitle', opts.subtitle.trim());
  if (!opts.end) args.push('--no-end');
  const { stdout } = await execFileAsync('python', args, {
    cwd: 'C:\\Aurivon\\pipeline', timeout: 180_000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf-8', windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  const res = JSON.parse(stdout.trim().split('\n').pop() || '{}') as { success?: boolean; error?: string; slides?: { file: string }[] };
  if (!res.success || !res.slides?.length) throw new Error(res.error || 'Slidy se nepodařilo vyrobit');

  const slides = res.slides.map(s => `/uploads/orders/${asset.zakazka_id}/ig/${name}/${s.file}`);
  const next: CarouselJson = {
    photoIds: picked.map(f => f.id), options: opts, slides, slides_for: picked.map(f => f.id).join(','),
    rendered_at: new Date().toISOString(),
  };
  const updated = await prisma.marketingAsset.update({
    where: { id: asset.id }, data: { kandidati_json: JSON.stringify(next), meta_media_id: null }, // nové slidy = nový Meta kontejner
    include: { zakazka: { include: { fotky: { orderBy: { orderIndex: 'asc' } } } } },
  });

  // Starší slidy tohoto podkladu pryč (nové jsou v nové složce — prohlížeč nevidí starou verzi z cache).
  for (const d of fs.existsSync(igDir) ? fs.readdirSync(igDir) : []) {
    if (d.startsWith(`carousel_${asset.id}_`) && d !== name) fs.rmSync(path.join(igDir, d), { recursive: true, force: true });
  }
  return updated;
}
