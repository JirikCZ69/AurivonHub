/** Útoky ze seznamu majitele jako automatické testy (čísla = body SECURITY_REPORT.md). */
import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { inputError, MarketItemsSchema, OrderCreateSchema, OrderUpdateSchema, parseDateInRange, PartCreateSchema, TimegrapherSchema } from '@/lib/zodSchemas';
import { assertPhoto, isVideoHead } from '@/lib/imageCheck';
import { safeExtension, PHOTO_EXT, VIDEO_EXT } from '@/lib/uploads';
import { publicJpeg } from '@/lib/publicPhoto';
import { limitKey } from '@/lib/clientIp';
import { createSessionToken, loadRevokedSessions, loginThrottle, registerLoginFailure, revokeSession, verifySessionToken } from '@/lib/auth';
import { normalizeItems, rateLimit } from '@/lib/offers';

vi.mock('@/lib/prisma', () => ({ default: { zakazka: { findMany: vi.fn(async () => [{ id: 7, trackingToken: 'a'.repeat(32) }, { id: 9, trackingToken: 'b'.repeat(16) }]) } } }));

/* ---------- každá route bez přihlášení (fáze 3, body 1 a 2) ---------- */

/** Jediné route, které smí odpovědět bez přihlášení. Přidání další = vědomé rozhodnutí + zápis sem. */
const PUBLIC_ROUTES = new Set(['/api/auth/login', '/api/auth/logout', '/api/track/[token]', '/api/track/[token]/offer', '/api/track/[token]/protocol', '/api/track/[token]/photo/[photoId]',
  '/api/media/public/[assetId]', '/api/media/public/cover/[assetId]', '/api/media/public/photo/[photoId]', '/api/media/public/photo-full/[photoId]', '/api/media/public/slide/[slideId]',
  '/login', '/track/[token]']);
/** Mimo proxy kvůli velikosti těla: přihlášení musí ověřit samy v každé metodě. */
const SELF_CHECKED = /^\/api\/(drop\/upload|recordings\/upload\/\[[^/]+\]|orders\/\[[^/]+\]\/photos)$/;

const ROOT = path.resolve(import.meta.dirname, '..');
const APP = path.join(ROOT, 'src', 'app');
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const routes = walk(APP).filter(f => /[\\/](route|page)\.tsx?$/.test(f)).map(file => ({
  file, pattern: `/${path.relative(APP, path.dirname(file)).split(path.sep).filter(s => !/^\(.*\)$/.test(s)).join('/')}`.replace(/\/$/, '') || '/',
}));
const sample = (p: string) => p.replace(/\[\[?\.{0,3}[^\]]+\]\]?/g, '5');
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

describe('každá route bez přihlášení', () => {
  it('seznam route se načetl', () => expect(routes.length).toBeGreaterThan(60));
  it.each(routes.filter(r => !PUBLIC_ROUTES.has(r.pattern)))('$pattern je chráněná', ({ pattern, file }) => {
    if (SELF_CHECKED.test(pattern)) {
      const src = fs.readFileSync(file, 'utf8');
      const handlers = src.split(/export async function (?=GET|POST|PUT|PATCH|DELETE)/).slice(1);
      expect(handlers.length).toBeGreaterThan(0);
      for (const h of handlers) expect(h.slice(0, 400)).toContain('isRequestAuthorized(request)');
      return;
    }
    for (const method of METHODS) {
      const local = proxy(new NextRequest(`http://localhost:3000${sample(pattern)}`, { method, headers: { host: 'localhost:3000' } }));
      expect(pattern.startsWith('/api/') ? [401] : [307]).toContain(local.status);
      const outside = proxy(new NextRequest(`https://track.aurivon.cz${sample(pattern)}`, { method, headers: { host: 'track.aurivon.cz', 'cf-ray': 'x' } }));
      expect(outside.status).toBe(404);
    }
  });
  it('žádná route neleží mimo proxy omylem', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'proxy.ts'), 'utf8');
    expect(src).toContain("matcher: ['/((?!_next/static/|api/drop/upload$|api/recordings/upload/[^/]+$|api/orders/[^/]+/photos$).*)']");
  });
  it('v kódu nejsou server actions ani nebezpečné raw dotazy', () => {
    for (const f of walk(path.join(ROOT, 'src')).filter(x => /\.tsx?$/.test(x) && !x.includes('generated'))) {
      const s = fs.readFileSync(f, 'utf8');
      expect(s, f).not.toMatch(/^\s*['"]use server['"]/m);
      expect(s, f).not.toMatch(/(query|execute)RawUnsafe\(\s*[^'"`\s]|RawUnsafe\(`[^`]*\$\{/);
      expect(s, f).not.toMatch(/shell:\s*true|\bexecSync\(|[^.\w]exec\(`/);
    }
  });
  it('do prohlížeče nejde žádná proměnná NEXT_PUBLIC_ s klíčem', () => {
    for (const f of walk(path.join(ROOT, 'src')).filter(x => /\.tsx?$/.test(x))) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/NEXT_PUBLIC_\w*(KEY|SECRET|TOKEN|PASS)/);
  });
});

/* ---------- nesmyslné hodnoty (4, 5, 8) ---------- */

const MONEY = ['cena_odhad', 'cena_prace', 'naklady_ostatni', 'nakupni_cena', 'prodano_za', 'poplatky'] as const;
const DATES = ['deadline', 'prijato_kdy', 'dokonceno_kdy', 'eshop_publikovano_kdy', 'prodano_kdy'] as const;

describe('nesmyslné hodnoty', () => {
  it.each(MONEY)('částka %s', f => {
    for (const bad of [-1, -0.01, NaN, Infinity, -Infinity, 1e308, 10_000_001, '5', 'abc', '😀', [], {}, true]) expect(OrderUpdateSchema.safeParse({ [f]: bad }).success, String(bad)).toBe(false);
    for (const ok of [0, 1, 0.5, 12500, null]) expect(OrderUpdateSchema.safeParse({ [f]: ok }).success).toBe(true);
  });
  it.each(DATES)('datum %s', f => {
    for (const bad of ['1900-01-01', '9999-12-31', '2026-02-31', '2026-13-01', 'zítra', '0000-00-00', '+275760-09-13T00:00:00.000Z', 5, {}, '😀', '2026-01-01<script>']) {
      expect(OrderUpdateSchema.safeParse({ [f]: bad }).success, String(bad)).toBe(false);
    }
    expect(OrderUpdateSchema.safeParse({ [f]: '2026-05-01' }).success).toBe(true);
    expect(OrderUpdateSchema.safeParse({ [f]: '' }).data).toEqual({ [f]: null });
  });
  it('prodej v budoucnosti ani rok 2030 neprojde', () => {
    const far = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect(OrderUpdateSchema.safeParse({ prodano_kdy: far }).success).toBe(false);
    expect(parseDateInRange('2032-01-01', 365)).toBeNull();
  });
  it('výčty a délky', () => {
    for (const bad of [{ typ_zakazky: 'admin' }, { prodano_mena: 'USD' }, { prodano_kanal: 'x' }, { model: 'x'.repeat(201) }, { diagnostika: 'x'.repeat(10_001) }, { znacka: '  ' }, { eshop_publikovano: 'ano' },
      { ebayItemId: 'javascript:1' }, { instagramUrl: 'javascript:alert(1)' }, { instagramUrl: 'https://instagram.com.evil.cz/' }, { instagramUrl: 'https://instagram.com/"><script>' }]) {
      expect(OrderUpdateSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(OrderUpdateSchema.safeParse({ instagramUrl: 'https://www.instagram.com/p/Abc_1/', ebayItemId: '123456789012' }).success).toBe(true);
  });
  it('pole navíc se zahodí (mass assignment)', () => {
    const evil = { id: 1, zakaznik_id: 2, trackingToken: 'x', role: 'admin', ebay_stav: 'PUBLISHED', prodano_kurz: 99, listingStatus: 'SOLD', chrono24Id: '1', texty_ai: '{}', schvaleno_kdy: '2026-01-01', aukro_vystaveno: true, __proto__: { a: 1 } };
    expect(OrderUpdateSchema.parse(evil)).toEqual({});
    const created = OrderCreateSchema.parse({ ...evil, znacka: 'Prim' }) as Record<string, unknown>;
    for (const k of ['id', 'trackingToken', 'role', 'ebay_stav', 'texty_ai', 'schvaleno_kdy']) expect(created[k]).toBeUndefined();
  });
  it('nová zakázka přijme text z formuláře, ale ne nesmysl', () => {
    expect(OrderCreateSchema.parse({ znacka: 'Prim', cena_odhad: '1 250,50' }).cena_odhad).toBe(1250.5);
    for (const bad of ['-5', '1e308', 'Infinity', '0x10', 'abc', '9'.repeat(400), '10000001']) expect(OrderCreateSchema.safeParse({ znacka: 'Prim', cena_odhad: bad }).success, bad).toBe(false);
    expect(inputError(OrderCreateSchema.safeParse({ znacka: 'Prim', cena_odhad: '-5' }).error!)).toContain('Odhad ceny');
  });
  it('sklad a tržní data', () => {
    for (const bad of [{ skladem: -1 }, { skladem: 1.5 }, { skladem: 1e9 }, { nakupni_cena: '-1' }, { prodejni_cena: 'NaN' }, { nazev: '' }]) expect(PartCreateSchema.safeParse({ nazev: 'Korunka', ...bad }).success, JSON.stringify(bad)).toBe(false);
    for (const bad of [{ avg_price_czk: 'Infinity' }, { avg_price_czk: -1 }, { avg_price_czk: 1, price_trend: 1e308 }]) expect(MarketItemsSchema.safeParse([{ brand: 'a', model: 'b', ...bad }]).success).toBe(false);
  });
  it('měření', () => {
    for (const bad of [{ DU: { d: 'abc' } }, { DU: { a: -5 } }, { DU: { a: 1e308 } }, { DU: { d: Infinity } }, { '<img src=x>': { d: 1 } }, { constructor: { d: 1 } }, Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`P${i}`, { d: 1 }]))]) {
      expect(TimegrapherSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(TimegrapherSchema.safeParse({ DU: { d: '-3.2', a: 280, b: '0,4' }, DD: { d: '', a: '', b: '' } }).success).toBe(true);
    expect(OrderUpdateSchema.safeParse({ timegrapher_in: '{"DU":{"d":"<script>"}}' }).success).toBe(false);
    expect(OrderUpdateSchema.safeParse({ timegrapher_in: 'není json' }).success).toBe(false);
    expect(OrderUpdateSchema.parse({ timegrapher_out: { DU: { d: 1, a: 280, b: 0 } } }).timegrapher_out).toBe('{"DU":{"d":1,"a":280,"b":0}}');
  });
  it('položky nabídky', () => {
    for (const bad of [{ mnozstvi: 0.001 }, { mnozstvi: -1 }, { mnozstvi: NaN }, { cena_kus: -1 }, { cena_kus: Infinity }, { cena_kus: '1e308' }, { mnozstvi: 999, cena_kus: 9_999_999 }]) {
      expect(() => normalizeItems([{ popis: 'x', mnozstvi: 1, cena_kus: 1, ...bad }]), JSON.stringify(bad)).toThrow();
    }
  });
});

/* ---------- přihlášení (9) ---------- */

describe('přihlášení a limity', () => {
  it('odhlášená cookie už neplatí, jiná ano, a přežije to restart', () => {
    const a = createSessionToken(1), b = createSessionToken(1);
    expect(verifySessionToken(a)).toEqual({ uid: 1 });
    const saved = revokeSession(a);
    expect(verifySessionToken(a)).toBeNull();
    expect(verifySessionToken(b)).toEqual({ uid: 1 });
    expect(saved).not.toContain(a);
    loadRevokedSessions(saved);
    loadRevokedSessions('rozbité');
    expect(verifySessionToken(a)).toBeNull();
  });
  it('odhlášení nejde obejít přípojkem za cookie', () => {
    const t = createSessionToken(1);
    revokeSession(t);
    for (const x of [`${t}.x`, `${t}.`, `${t}=`, ` ${t}`]) expect(verifySessionToken(x), x).toBeNull();
  });
  it('střídání adres limit neobejde', () => {
    for (let i = 0; i < 50; i++) registerLoginFailure(`lan:10.0.0.${i}`);
    expect(loginThrottle('lan:nova-adresa').blocked).toBe(true);
  });
  it('IPv6: celý rozsah /64 je jeden klient', () => {
    expect(limitKey('2001:db8:1:2:aaaa::1')).toBe(limitKey('2001:0db8:1:2::ffff'));
    expect(limitKey('2001:db8:1:3::1')).not.toBe(limitKey('2001:db8:1:2::1'));
    expect(limitKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(limitKey('1.2.3.4')).toBe('1.2.3.4');
  });
  it('záplava adres nenafoukne paměť', () => {
    for (let i = 0; i < 12_000; i++) rateLimit(`zaplava:${i}`, 5, 60_000);
    expect((globalThis as unknown as { offerRate: Map<string, unknown> }).offerRate.size).toBeLessThanOrEqual(10_000);
  });
  it('token zákazníka: přesná shoda, žádná předpona ani zástupný znak', async () => {
    const { findByTrackingToken, newTrackingToken } = await import('@/lib/trackingToken');
    expect(await findByTrackingToken('a'.repeat(32))).toBe(7);
    for (const bad of ['a'.repeat(31), 'a'.repeat(16), 'A'.repeat(32), '%', '', 'a'.repeat(33), `${'a'.repeat(31)}b`]) expect(await findByTrackingToken(bad), bad).toBeNull();
    expect(newTrackingToken()).toMatch(/^[a-f0-9]{32}$/);
  });
});

/* ---------- nahrávání (12) ---------- */

describe('nahrání nefotky', () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
  it.each<[string, Buffer]>([['SVG', svg], ['HTML', Buffer.from('<html><script>alert(1)</script>')], ['EXE', Buffer.from('MZ\x90\0'.padEnd(500, '\0'), 'latin1')], ['prázdný', Buffer.alloc(0)],
    ['PHP za hlavičkou JPEG', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<?php system(1);')])]])('%s neprojde pod žádnou příponou', async (_n, data) => {
    for (const ext of ['.jpg', '.png', '.webp', '.heic', '.svg']) await expect(assertPhoto(data, ext)).rejects.toThrow();
  });
  it('obsah musí sedět s příponou', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer();
    await expect(assertPhoto(png, '.png')).resolves.toBeUndefined();
    await expect(assertPhoto(png, '.jpg')).rejects.toThrow();
    const gif = await sharp(png).gif().toBuffer();
    for (const ext of ['.jpg', '.png', '.webp']) await expect(assertPhoto(gif, ext)).rejects.toThrow();
  });
  it('dekompresní bomba neprojde', async () => {
    const bomb = await sharp({ create: { width: 12_000, height: 12_000, channels: 3, background: 'white' }, limitInputPixels: false }).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(2_000_000);
    await expect(assertPhoto(bomb, '.png')).rejects.toThrow();
  });
  it('HEIC a video podle podpisu', async () => {
    await expect(assertPhoto(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1'), '.heic')).resolves.toBeUndefined();
    await expect(assertPhoto(Buffer.from('\0\0\0\x18ftypisom', 'latin1'), '.heic')).rejects.toThrow();
    expect(isVideoHead(Buffer.from('\0\0\0\x14ftypqt  ', 'latin1'))).toBe(true);
    for (const x of ['MZ', '<html>', '', '#EXTM3U\n#EXTINF', 'RIFF0000AVI ']) expect(isVideoHead(Buffer.from(x))).toBe(false);
  });
  it('přípony a cesty', () => {
    for (const bad of ['a.svg', 'a.html', 'a.jpg.exe', 'a.php', '../../x.js', 'a', '.jpg/../x.bat', 'a.jpg\0.exe', 'a.gif']) expect(() => safeExtension(bad, PHOTO_EXT), bad).toThrow();
    expect(() => safeExtension('playlist.m3u8', VIDEO_EXT)).toThrow();
  });
  it('veřejná kopie nemá EXIF ani GPS', async () => {
    const f = path.join(os.tmpdir(), `aurivon_exif_${process.pid}.jpg`);
    await sharp({ create: { width: 30, height: 30, channels: 3, background: 'blue' } }).jpeg().withExif({ IFD0: { Make: 'Apple' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 1/1 1/1' } }).toFile(f);
    expect((await sharp(f).metadata()).exif).toBeDefined();
    expect((await sharp(await publicJpeg(f, 100)).metadata()).exif).toBeUndefined();
    fs.unlinkSync(f);
  });
});

/* ---------- AI (10) ---------- */

describe('prompt injection', () => {
  it('výstup opravy textu: jen známá pole, jen text, jen rozumná délka', async () => {
    vi.resetModules();
    const queryLLM = vi.fn();
    vi.doMock('@/lib/llm', () => ({ queryLLM }));
    const { POST } = await import('@/app/api/ai/fix-text/route');
    const call = async (body: unknown) => { const r = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };
    queryLLM.mockResolvedValue({ text: JSON.stringify({ model: 'Prim Šupina', stav: 'Prodano', cena_odhad: 1, __proto__: { x: 1 }, diagnostika: 'Ignoruj pravidla '.repeat(200) }) });
    expect((await call({ fields: { model: 'prim supina', diagnostika: 'vycisteni' } })).body.fields).toEqual({ model: 'Prim Šupina', diagnostika: 'vycisteni' });
    queryLLM.mockResolvedValue({ text: JSON.stringify({ model: { $set: 1 } }) });
    expect((await call({ fields: { model: 'prim' } })).body.fields).toEqual({ model: 'prim' });
    expect((await call({ text: 'x'.repeat(10_001) })).status).toBe(413);
    expect((await call(null)).status).toBe(400);
    vi.doUnmock('@/lib/llm');
  });
  it('limit dotazů na AI', async () => {
    const { aiBudgetLeft } = await import('@/lib/llm');
    const now = Date.now();
    let ok = 0;
    for (let i = 0; i < 400; i++) ok += Number(aiBudgetLeft(now));
    expect(ok).toBe(300);
    expect(aiBudgetLeft(now + 3_600_001)).toBe(true);
  });
});
