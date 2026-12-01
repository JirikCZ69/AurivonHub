/**
 * eBay Sell API (Inventory + Account) — vystavení a stažení inzerátu zakázky „Na prodej".
 *
 * Ověřeno v dokumentaci eBay (developer.ebay.com, 11/2026):
 *  - Inventory API: inventory item (SKU) → offer → publishOffer = aktivní inzerát (vrací listingId).
 *  - Pro publish je nutné: title, description, aspects, imageUrls (min. 1), condition, quantity,
 *    categoryId, merchantLocationKey, pricingSummary.price, listingDuration a tři business policies
 *    (payment, return, fulfillment) — účet musí být přihlášený do Business Policies.
 *  - withdrawOffer ukončí inzerát (offer zůstane, jde znovu publikovat).
 *  - Token: OAuth authorization code grant (uživatelský souhlas) se scopy sell.inventory a sell.account;
 *    access token platí ~2 h, refresh token ~18 měsíců.
 *  - Sandbox: stejné API na api.sandbox.ebay.com / auth.sandbox.ebay.com se sandbox klíči a testovacím uživatelem.
 *  - Inzeráty vytvořené přes Inventory API nejdou upravovat v Seller Hubu — jen přes API.
 *  - Fotky: imageUrls z vlastního serveru eBay NEkopíruje (inzerát na ně jen odkazuje — ověřeno 19. 11. 2026,
 *    podepsané odkazy se nenačítaly). Proto se fotky nahrají souborem přes Media API (create_image_from_file)
 *    na eBay Picture Services a do inzerátu jdou adresy i.ebayimg.com. Hub nemusí být z internetu vidět.
 *
 * Tajné klíče jen v .env.local: EBAY_APP_ID (Client ID), EBAY_CERT_ID (Client Secret), EBAY_RU_NAME,
 * EBAY_ENV=sandbox|production. Refresh token a nastavení (marketplace, policies, lokace) v DB
 * (SocialIntegrationConfig platform="ebay"). Nic se nevypisuje do logu.
 */
import type { Fotka, Zakazka } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import { publicJpeg } from '@/lib/publicPhoto';
import { withRetry } from '@/lib/retry';
import { parseTimegrapher } from '@/lib/protocol';
import { diagnosticLines } from '@/lib/orderFacts';
import { movementOf } from '@/lib/aukro';
import { recordOrderEvent } from '@/lib/orderEvents';
import { isSoldState } from '@/lib/orderStates';
import fs from 'fs';
import path from 'path';
import { withCustomerTexts } from '@/lib/customerTexts';

export const EBAY_SCOPES = [
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.account',
];

export type EbaySettings = {
  marketplaceId: string;      // EBAY_DE, EBAY_GB, EBAY_US…
  currency: string;           // EUR / GBP / USD (podle marketplace)
  categoryId: string;         // 31387 = Wristwatches
  merchantLocationKey: string;
  paymentPolicyId: string;
  returnPolicyId: string;
  fulfillmentPolicyId: string;
  department: string;         // men / women / unisex — povinný parametr „Abteilung"/„Department" v kategorii hodinek
};

export const DEPARTMENTS: Record<string, { cs: string; de: string; en: string }> = {
  men: { cs: 'Pánské', de: 'Herren', en: 'Men' },
  women: { cs: 'Dámské', de: 'Damen', en: 'Women' },
  unisex: { cs: 'Unisex', de: 'Unisex Erwachsene', en: 'Unisex Adults' },
};

type EbayMeta = Partial<EbaySettings> & { refreshToken?: string; refreshExpiresAt?: string; env?: string; user?: string };

export class EbayError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const MARKETPLACES: Record<string, { currency: string; lang: string; label: string }> = {
  EBAY_DE: { currency: 'EUR', lang: 'de-DE', label: 'eBay.de (EUR)' },
  EBAY_GB: { currency: 'GBP', lang: 'en-GB', label: 'eBay.co.uk (GBP)' },
  EBAY_US: { currency: 'USD', lang: 'en-US', label: 'eBay.com (USD)' },
  EBAY_AT: { currency: 'EUR', lang: 'de-AT', label: 'eBay.at (EUR)' },
};

export function ebayEnv(): 'sandbox' | 'production' {
  return process.env.EBAY_ENV === 'production' ? 'production' : 'sandbox';
}
const apiBase = () => (ebayEnv() === 'production' ? 'https://api.ebay.com' : 'https://api.sandbox.ebay.com');
const mediaBase = () => (ebayEnv() === 'production' ? 'https://apim.ebay.com' : 'https://apim.sandbox.ebay.com');
const authBase = () => (ebayEnv() === 'production' ? 'https://auth.ebay.com' : 'https://auth.sandbox.ebay.com');

function credentials() {
  const id = process.env.EBAY_APP_ID?.trim();
  const secret = process.env.EBAY_CERT_ID?.trim();
  const ruName = process.env.EBAY_RU_NAME?.trim();
  return id && secret && ruName ? { id, secret, ruName } : null;
}

async function loadConfig() {
  const cfg = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'ebay' } });
  let meta: EbayMeta = {};
  try { meta = JSON.parse(cfg?.metadata_json || '{}'); } catch { meta = {}; }
  return { cfg, meta };
}

async function saveMeta(patch: EbayMeta, token?: { access: string; expiresAt: Date }) {
  const { meta } = await loadConfig();
  const next = JSON.stringify({ ...meta, ...patch });
  await prisma.socialIntegrationConfig.upsert({
    where: { platform: 'ebay' },
    create: { platform: 'ebay', metadata_json: next, access_token: token?.access ?? null, token_expires_at: token?.expiresAt ?? null },
    update: { metadata_json: next, ...(token ? { access_token: token.access, token_expires_at: token.expiresAt } : {}) },
  });
}

export type EbayStatus = {
  env: 'sandbox' | 'production';
  credentials: boolean;
  connected: boolean;
  refreshExpiresAt: string | null;
  settings: Partial<EbaySettings>;
  problems: string[];
  ready: boolean;
};

export async function getEbayStatus(): Promise<EbayStatus> {
  const { meta } = await loadConfig();
  const env = ebayEnv();
  const problems: string[] = [];
  const creds = !!credentials();
  if (!creds) problems.push('V .env.local chybí EBAY_APP_ID, EBAY_CERT_ID nebo EBAY_RU_NAME.');
  const connected = !!meta.refreshToken && meta.env === env && (!meta.refreshExpiresAt || new Date(meta.refreshExpiresAt) > new Date());
  if (creds && !connected) problems.push(`Účet eBay (${env}) není propojený — v Nastavení klikněte na „Propojit eBay".`);
  const s: Partial<EbaySettings> = {
    marketplaceId: meta.marketplaceId, currency: meta.currency, categoryId: meta.categoryId || '31387',
    merchantLocationKey: meta.merchantLocationKey, paymentPolicyId: meta.paymentPolicyId,
    returnPolicyId: meta.returnPolicyId, fulfillmentPolicyId: meta.fulfillmentPolicyId, department: meta.department,
  };
  const need: [keyof EbaySettings, string][] = [
    ['marketplaceId', 'marketplace'], ['merchantLocationKey', 'lokace zboží'], ['paymentPolicyId', 'platební podmínky'],
    ['returnPolicyId', 'podmínky vrácení'], ['fulfillmentPolicyId', 'podmínky dopravy'], ['department', 'oddělení (pánské / dámské / unisex)'],
  ];
  const missing = need.filter(([k]) => !s[k]).map(([, l]) => l);
  if (connected && missing.length) problems.push(`V Nastavení eBay doplňte: ${missing.join(', ')}.`);
  return {
    env, credentials: creds, connected, refreshExpiresAt: meta.refreshExpiresAt || null,
    settings: s, problems, ready: creds && connected && !missing.length,
  };
}

// ── OAuth ────────────────────────────────────────────────────────────────────

export const EBAY_STATE_COOKIE = 'aurivon_ebay_state';

export function authorizeUrl(state: string): string {
  const c = credentials();
  if (!c) throw new EbayError('Chybí klíče eBay v .env.local');
  const q = new URLSearchParams({ client_id: c.id, redirect_uri: c.ruName, response_type: 'code', scope: EBAY_SCOPES.join(' '), state });
  return `${authBase()}/oauth2/authorize?${q}`;
}

async function tokenRequest(body: Record<string, string>) {
  const c = credentials();
  if (!c) throw new EbayError('Chybí klíče eBay v .env.local');
  const res = await fetch(`${apiBase()}/identity/v1/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}` },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new EbayError(`eBay odmítl přihlášení: ${data.error_description || data.error || res.status}`, 502);
  }
  return data as { access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number };
}

/** Výměna autorizačního kódu (z návratu po souhlasu na eBay) za tokeny. */
export async function exchangeCode(code: string) {
  const c = credentials();
  if (!c) throw new EbayError('Chybí klíče eBay v .env.local');
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: c.ruName });
  if (!t.refresh_token) throw new EbayError('eBay nevrátil refresh token', 502);
  await saveMeta(
    { refreshToken: t.refresh_token, refreshExpiresAt: new Date(Date.now() + (t.refresh_token_expires_in || 47_304_000) * 1000).toISOString(), env: ebayEnv() },
    { access: t.access_token, expiresAt: new Date(Date.now() + t.expires_in * 1000) },
  );
}

async function accessToken(): Promise<string> {
  const { cfg, meta } = await loadConfig();
  if (!meta.refreshToken || meta.env !== ebayEnv()) throw new EbayError('Účet eBay není propojený (Nastavení → eBay)', 409);
  if (cfg?.access_token && cfg.token_expires_at && cfg.token_expires_at.getTime() > Date.now() + 120_000) return cfg.access_token;
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: meta.refreshToken, scope: EBAY_SCOPES.join(' ') });
  await saveMeta({}, { access: t.access_token, expiresAt: new Date(Date.now() + t.expires_in * 1000) });
  return t.access_token;
}

export async function disconnectEbay() {
  await saveMeta({ refreshToken: undefined, refreshExpiresAt: undefined });
  await prisma.socialIntegrationConfig.updateMany({ where: { platform: 'ebay' }, data: { access_token: null, token_expires_at: null } });
}

export async function saveEbaySettings(input: Partial<EbaySettings>) {
  const patch: EbayMeta = {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 100) : undefined);
  if (input.marketplaceId !== undefined) {
    const m = str(input.marketplaceId) || '';
    if (m && !MARKETPLACES[m]) throw new EbayError('Neznámý marketplace');
    patch.marketplaceId = m;
    patch.currency = m ? MARKETPLACES[m].currency : '';
  }
  for (const k of ['categoryId', 'merchantLocationKey', 'paymentPolicyId', 'returnPolicyId', 'fulfillmentPolicyId'] as const) {
    if (input[k] !== undefined) patch[k] = str(input[k]) || '';
  }
  if (input.department !== undefined) {
    const d = str(input.department) || '';
    if (d && !DEPARTMENTS[d]) throw new EbayError('Neznámé oddělení');
    patch.department = d;
  }
  await saveMeta(patch);
}

// ── Volání API ───────────────────────────────────────────────────────────────

type EbayApiError = { errors?: { errorId?: number; message?: string; longMessage?: string; parameters?: { name: string; value: string }[] }[] };

async function api<T = unknown>(method: string, path: string, body?: unknown, lang?: string): Promise<{ status: number; data: T }> {
  const token = await accessToken();
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      // fetch (undici) jinak posílá „Accept-Language: *", které Inventory API odmítá.
      'Accept-Language': lang || 'en-US',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(lang ? { 'Content-Language': lang } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok) {
    const errs = (data as EbayApiError).errors || [];
    const msg = errs.map(e => e.longMessage || e.message).filter(Boolean).join(' | ') || `HTTP ${res.status}`;
    const err = new EbayError(`eBay: ${msg}`, res.status >= 500 ? 502 : 400) as EbayError & { ebayErrors?: EbayApiError['errors'] };
    err.ebayErrors = errs;
    throw err;
  }
  return { status: res.status, data: data as T };
}

/**
 * Lokace zboží (Inventory API) — eBay ji na webu nenabízí, zakládá se jen přes API. Stačí město, PSČ a země
 * (kupujícím se ukazuje jen město / země). Klíč je pevný „aurivon-<psč>"; existující se nepřepisuje.
 */
export async function createLocation(input: { city: string; postalCode: string; country: string }) {
  const city = input.city.replace(/\s+/g, ' ').trim().slice(0, 64);
  const postalCode = input.postalCode.replace(/\s+/g, '').slice(0, 12);
  const country = input.country.toUpperCase();
  if (!city || !/^[0-9A-Z-]{3,12}$/i.test(postalCode) || !/^[A-Z]{2}$/.test(country)) {
    throw new EbayError('Vyplňte město, PSČ a zemi (např. CZ).', 400);
  }
  const key = `aurivon-${postalCode.toLowerCase()}`;
  await api('POST', `/sell/inventory/v1/location/${encodeURIComponent(key)}`, {
    location: { address: { city, postalCode, country } },
    locationTypes: ['WAREHOUSE'],
    name: `Aurivon ${city}`,
    merchantLocationStatus: 'ENABLED',
  });
  await saveEbaySettings({ merchantLocationKey: key });
  return key;
}

/** Pomocník pro Nastavení: business policies a lokace z účtu (ID se pak jen vyberou). */
export async function fetchAccountSetup(marketplaceId: string) {
  const q = `?marketplace_id=${encodeURIComponent(marketplaceId)}`;
  const [pay, ret, ful, loc] = await Promise.allSettled([
    api<{ paymentPolicies?: { paymentPolicyId: string; name: string }[] }>('GET', `/sell/account/v1/payment_policy${q}`),
    api<{ returnPolicies?: { returnPolicyId: string; name: string }[] }>('GET', `/sell/account/v1/return_policy${q}`),
    api<{ fulfillmentPolicies?: { fulfillmentPolicyId: string; name: string }[] }>('GET', `/sell/account/v1/fulfillment_policy${q}`),
    api<{ locations?: { merchantLocationKey: string; name?: string; location?: { address?: { city?: string; country?: string } } }[] }>('GET', '/sell/inventory/v1/location'),
  ]);
  const val = <T,>(r: PromiseSettledResult<{ data: T }>) => (r.status === 'fulfilled' ? r.value.data : null);
  const err = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : null);
  const locations = (val(loc)?.locations || []).map(l => ({ id: l.merchantLocationKey, name: [l.name, l.location?.address?.city, l.location?.address?.country].filter(Boolean).join(', ') }));
  // Česky a každá chyba jen jednou (tři druhy podmínek vrací při nezapnutých Business Policies stejnou hlášku).
  const czech = (m: string) => /not eligible for Business Polic/i.test(m)
    ? 'Účet nemá zapnuté Business Policies (podmínky prodeje). Zapněte je na eBay (Seller Hub → Konto → Business policies) a vytvořte platbu, vrácení a dopravu — pak znovu „Načíst z účtu eBay".'
    : m;
  const errors = [...new Set([err(pay), err(ret), err(ful), err(loc)].filter((m): m is string => !!m).map(czech))];
  if (val(loc) && !locations.length) errors.push('Lokace zboží zatím žádná — eBay ji na webu nenabízí; vytvořte ji výše (město, PSČ, země odeslání).');
  return {
    payment: (val(pay)?.paymentPolicies || []).map(p => ({ id: p.paymentPolicyId, name: p.name })),
    return: (val(ret)?.returnPolicies || []).map(p => ({ id: p.returnPolicyId, name: p.name })),
    fulfillment: (val(ful)?.fulfillmentPolicies || []).map(p => ({ id: p.fulfillmentPolicyId, name: p.name })),
    locations,
    errors,
  };
}

// ── Inzerát ze zakázky ───────────────────────────────────────────────────────

export type EbayOrder = Zakazka & { fotky: Fotka[] };

export type EbayPreview = {
  ready: boolean;
  missing: string[];
  sku: string;
  title: string;
  description: string;
  condition: 'USED_EXCELLENT';
  aspects: Record<string, string[]>;
  photoIds: number[];
  price: number | null;      // v měně marketplace — zadává hodinář (Hub nepřepočítává kurzy)
  currency: string | null;
  marketplaceId: string | null;
  categoryId: string;
  alreadyListed: string | null;
};

const MOVEMENT_EN: Record<string, string> = {
  'Mechanický - automatický': 'Mechanical (Automatic)',
  'Mechanický - ruční nátah': 'Mechanical (Hand-winding)',
  'Quartz - bateriový': 'Quartz (Battery)',
};

const MOVEMENT_DE: Record<string, string> = {
  'Mechanický - automatický': 'Mechanisch (Automatischer Aufzug)',
  'Mechanický - ruční nátah': 'Mechanisch (Handaufzug)',
  'Quartz - bateriový': 'Quarz',
};

/** Materiál pouzdra z české poznámky → hodnoty, které eBay v kategorii hodinek zná. Neznámý → null (zůstane jen v popisu). */
export function caseMaterialOf(raw: string | null | undefined): { de: string; en: string } | null {
  const t = (raw || '').toLowerCase();
  const grade = /316\s*l/.test(t) ? ' 316L' : '';
  if (/zlacen|pozlac|gold.?plated|vergoldet/.test(t)) return { de: 'Vergoldet', en: 'Gold Plated' };
  if (/ocel|nerez|steel|edelstahl/.test(t)) return { de: `Edelstahl${grade}`, en: `Stainless Steel${grade}` };
  if (/titan/.test(t)) return { de: 'Titan', en: 'Titanium' };
  if (/mosaz|brass|messing/.test(t)) return { de: /chrom/.test(t) ? 'Messing, verchromt' : 'Messing', en: /chrom/.test(t) ? 'Chrome-plated Brass' : 'Brass' };
  if (/zlato|gold/.test(t)) return { de: 'Gold', en: 'Gold' };
  return null;
}

const en = (n: number, d: number) => n.toFixed(d);

export function buildEbayPreview(raw: EbayOrder, settings: Partial<EbaySettings>, price: number | null): EbayPreview {
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  const o = withCustomerTexts(raw);
  const brand = (o.znacka || '').trim();
  const model = (o.model || '').trim();
  const head = brand && model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  const mv = movementOf(o);
  const cal = (o.kalibr || '').trim();
  const serviced = diagnosticLines(o.diagnostika).length > 0 || parseTimegrapher(o.timegrapher_out).length > 0;

  // Název max 80 znaků (limit eBay), nejdůležitější slova vpředu.
  let title = head.slice(0, 80);
  for (const part of [mv.mechanical ? 'Mechanical Watch' : 'Watch', cal ? `Cal. ${cal.replace(/^(kal(ibr)?\.?\s*|cal\.?\s*)/i, '')}` : '', serviced ? 'Serviced' : '']) {
    if (part && `${title} ${part}`.length <= 80) title = `${title} ${part}`;
  }

  const tg = parseTimegrapher(o.timegrapher_out);
  const vals = (k: 'd' | 'a' | 'b') => tg.map(r => r[k]).filter((v): v is number => v !== null);
  const d = vals('d'), a = vals('a'), b = vals('b');
  const rng = (v: number[], dg: number, signed = false) => {
    const f = (x: number) => (signed && x > 0 ? '+' : '') + en(x, dg);
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? f(lo) : `${f(lo)} to ${f(hi)}`;
  };
  const tgLine = tg.length
    ? `Timegrapher after service (${tg.length} position${tg.length === 1 ? '' : 's'}): ${[
      d.length && `rate ${rng(d, 1, true)} s/day`, a.length && `amplitude ${rng(a.map(Math.round), 0)}°`, b.length && `beat error ${rng(b, 1)} ms`,
    ].filter(Boolean).join(', ')}.`
    : '';

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const mat = caseMaterialOf(o.material_pouzdra);
  const sizeRaw = (o.eshop_velikost || '').trim();
  const size = /^\d+([.,]\d+)?$/.test(sizeRaw) ? `${sizeRaw.replace(',', '.')} mm` : sizeRaw;
  const specs = [
    ['Brand', brand], ['Model', model], ['Caliber', cal], ['Movement', MOVEMENT_EN[mv.aukro] || ''],
    ['Case material', mat?.en || ''], ['Dial', (o.eshop_cifernik_en || '').trim()], ['Case size', size],
  ].filter(([, v]) => v);
  const description = [
    `<h2>${esc(head)}</h2>`,
    o.eshop_popis_en?.trim() ? `<p>${esc(o.eshop_popis_en.trim()).replace(/\n+/g, '</p><p>')}</p>` : '',
    specs.length ? `<ul>${specs.map(([k, v]) => `<li><b>${k}:</b> ${esc(v)}</li>`).join('')}</ul>` : '',
    o.eshop_kondice_en?.trim() ? `<p><b>Condition:</b> ${esc(o.eshop_kondice_en.trim())}</p>` : '',
    tgLine ? `<p>${esc(tgLine)}</p>` : '',
    `<p>${serviced ? 'Serviced by Aurivon Atelier, Czech Republic. ' : ''}Water resistance is not guaranteed.</p>`,
  ].filter(Boolean).join('\n');

  // Názvy i hodnoty parametrů jsou v jazyce marketplace (eBay.de/.at chce „Marke", „Abteilung"…, ne anglické názvy).
  const de = (MARKETPLACES[settings.marketplaceId || '']?.lang || '').startsWith('de');
  const dept = DEPARTMENTS[settings.department || ''];
  const aspects: Record<string, string[]> = de
    ? { Marke: [brand || 'Markenlos'], Produktart: ['Armbanduhr'], Anzeigeformat: ['Analog'] }
    : { Brand: [brand || 'Unbranded'], Type: ['Wristwatch'], Display: ['Analog'] };
  if (dept) aspects[de ? 'Abteilung' : 'Department'] = [de ? dept.de : dept.en];
  if (model) aspects[de ? 'Modell' : 'Model'] = [model];
  const mvName = de ? MOVEMENT_DE[mv.aukro] : MOVEMENT_EN[mv.aukro];
  if (mvName) aspects[de ? 'Uhrwerk' : 'Movement'] = [mvName];
  if (mat) aspects[de ? 'Gehäusematerial' : 'Case Material'] = [de ? mat.de : mat.en];
  if (cal) aspects[de ? 'Kaliber' : 'Caliber'] = [cal];
  if (size) aspects[de ? 'Gehäusegröße' : 'Case Size'] = [size];

  const photoIds = [...o.fotky].sort((x, y) => x.orderIndex - y.orderIndex || x.id - y.id).slice(0, 24).map(f => f.id);
  const missing: string[] = [];
  if (!photoIds.length) missing.push('fotky (nahrajte aspoň jednu)');
  if (!price || price <= 0) missing.push(`cena v ${settings.currency || 'měně marketplace'}`);
  if (!o.eshop_popis_en?.trim()) missing.push('anglický popis (E-shop → popis EN)');
  if (!brand) missing.push('značka');
  if (!settings.marketplaceId) missing.push('marketplace v Nastavení eBay');
  if (!dept) missing.push('oddělení (pánské / dámské / unisex) v Nastavení eBay');

  return {
    ready: missing.length === 0,
    missing,
    sku: `AUR-${o.id}`,
    title,
    description,
    condition: 'USED_EXCELLENT',
    aspects,
    photoIds,
    price: price && price > 0 ? Math.round(price * 100) / 100 : null,
    currency: settings.currency || null,
    marketplaceId: settings.marketplaceId || null,
    categoryId: settings.categoryId || '31387',
    alreadyListed: o.ebayItemId,
  };
}

const IMAGE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic' };

/** Nahraje fotky zakázky na eBay Picture Services (Media API) a vrátí jejich adresy i.ebayimg.com v daném pořadí. */
async function uploadPhotos(fotky: Fotka[], ids: number[]): Promise<string[]> {
  const token = await accessToken();
  const publicDir = path.join(process.cwd(), 'public');
  const urls: string[] = [];
  for (const id of ids) {
    const f = fotky.find(x => x.id === id);
    if (!f) continue;
    const disk = path.join(publicDir, ...f.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
    if (!disk.startsWith(publicDir + path.sep) || !fs.existsSync(disk)) throw new EbayError(`Fotka ${id} chybí na disku`);
    const type = IMAGE_TYPES[path.extname(disk).toLowerCase()];
    if (!type) throw new EbayError(`Fotka ${id}: nepodporovaný formát ${path.extname(disk)}`);
    const form = new FormData();
    // Bez EXIF a GPS: fotka na eBay je veřejná.
    form.append('image', new Blob([new Uint8Array(await publicJpeg(disk, 4000))], { type: 'image/jpeg' }), `foto_${id}.jpg`);
    const res = await fetch(`${mediaBase()}/commerce/media/v1_beta/image/create_image_from_file`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'en-US' },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    const data = await res.json().catch(() => ({})) as { imageUrl?: string } & EbayApiError;
    if (!res.ok || !data.imageUrl) {
      const msg = (data.errors || []).map(e => e.longMessage || e.message).filter(Boolean).join(' | ') || `HTTP ${res.status}`;
      throw new EbayError(`eBay (nahrání fotky ${id}): ${msg}`, res.status >= 500 ? 502 : 400);
    }
    urls.push(data.imageUrl);
  }
  if (!urls.length) throw new EbayError('Žádná fotka se nenahrála');
  return urls;
}

class EbayWithdrawnError extends EbayError {}

/**
 * Vystavení schváleného náhledu. Ochrana proti dvojímu vystavení: atomický zámek ebay_stav=PUBLISHING
 * (projde jen ze stavu bez inzerátu / po chybě / po stažení) a unikátní ebayItemId v DB.
 */
export async function publishToEbay(orderId: number, price: number): Promise<{ listingId: string; offerId: string; env: string }> {
  const status = await getEbayStatus();
  if (!status.ready) throw new EbayError(status.problems.join(' ') || 'eBay není připravený', 409);
  const order = await prisma.zakazka.findUnique({ where: { id: orderId }, include: { fotky: true } });
  if (!order) throw new EbayError('Zakázka nenalezena', 404);
  if (order.stav !== 'Na prodej') throw new EbayError('Na eBay jde vystavit jen zakázka ve stavu „Na prodej"', 409);
  const p = buildEbayPreview(order, status.settings, price);
  if (p.alreadyListed) throw new EbayError(`Hodinky už na eBay jsou (listing ${p.alreadyListed})`, 409);
  if (!p.ready) throw new EbayError(`Chybí: ${p.missing.join(', ')}`);

  const lock = await prisma.zakazka.updateMany({
    where: { id: orderId, ebayItemId: null, OR: [{ ebay_stav: null }, { ebay_stav: { in: ['ERROR', 'ENDED'] } }] },
    data: { ebay_stav: 'PUBLISHING', ebay_chyba: null },
  });
  if (lock.count !== 1) throw new EbayError('Vystavení už probíhá nebo inzerát existuje', 409);

  const s = status.settings as EbaySettings;
  const lang = MARKETPLACES[s.marketplaceId].lang;
  try {
    const imageUrls = await uploadPhotos(order.fotky, p.photoIds);
    await api('PUT', `/sell/inventory/v1/inventory_item/${encodeURIComponent(p.sku)}`, {
      availability: { shipToLocationAvailability: { quantity: 1 } },
      condition: p.condition,
      product: { title: p.title, description: p.description, aspects: p.aspects, imageUrls },
    }, lang);

    const offerBody = {
      sku: p.sku, marketplaceId: s.marketplaceId, format: 'FIXED_PRICE', availableQuantity: 1, categoryId: p.categoryId,
      listingDescription: p.description, listingDuration: 'GTC', merchantLocationKey: s.merchantLocationKey,
      listingPolicies: { paymentPolicyId: s.paymentPolicyId, returnPolicyId: s.returnPolicyId, fulfillmentPolicyId: s.fulfillmentPolicyId },
      pricingSummary: { price: { value: p.price!.toFixed(2), currency: s.currency } },
    };
    let offerId = order.ebay_offer_id;
    if (offerId) {
      await api('PUT', `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`, offerBody, lang);
    } else {
      // Offer pro SKU už může existovat (např. po přerušeném pokusu) — pak se použije.
      const existing = await api<{ offers?: { offerId: string; marketplaceId: string }[] }>('GET', `/sell/inventory/v1/offer?sku=${encodeURIComponent(p.sku)}`).catch(() => null);
      offerId = existing?.data.offers?.find(x => x.marketplaceId === s.marketplaceId)?.offerId ?? null;
      if (offerId) await api('PUT', `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`, offerBody, lang);
      else offerId = (await api<{ offerId: string }>('POST', '/sell/inventory/v1/offer', offerBody, lang)).data.offerId;
      await prisma.zakazka.update({ where: { id: orderId }, data: { ebay_offer_id: offerId } });
    }

    // eBay zpracovává uložený produkt se zpožděním: publish hned po PUT občas vrátí „Product not found"
    // nebo systémovou chybu (ověřeno 19. 11. 2026) — zkusí se znovu s rostoucí pauzou.
    const transient = (e: unknown) => e instanceof EbayError && (e.status >= 500 || /product not found|system error|internal error/i.test(e.message));
    let pub: { data: { listingId: string } } | null = null;
    for (const wait of [0, 4_000, 8_000, 15_000]) {
      if (wait) await new Promise(r => setTimeout(r, wait));
      try { pub = await api<{ listingId: string }>('POST', `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`); break; }
      catch (e) { if (!transient(e) || wait === 15_000) throw e; }
    }
    if (!pub) throw new EbayError('eBay inzerát nezveřejnil', 502);
    const listingId = pub.data.listingId;
    // Inzerát už je živý: zápis se při zamčené DB opakuje, jinak by o něm Hub nevěděl.
    const saved = await withRetry(() => prisma.zakazka.update({
      where: { id: orderId },
      data: { ebayItemId: listingId, ebay_stav: 'PUBLISHED', ebay_chyba: null, listingStatus: 'LISTED', listedAt: new Date() },
    }));
    await recordOrderEvent(orderId, 'EBAY_PUBLISHED', null, null, { listingId, offerId, env: ebayEnv(), price: p.price, currency: s.currency })
      .catch(e => console.error('[eBay] Událost EBAY_PUBLISHED se nezapsala:', e));
    // Hodinky se během vystavování prodaly jinde (nebo se vrátily z prodeje) → inzerát hned stáhnout.
    if (saved.stav !== 'Na prodej') {
      const { delistWatchFromMarketplaces } = await import('@/lib/omnichannelDelist');
      if (isSoldState(saved.stav)) await delistWatchFromMarketplaces(orderId);
      else await withdrawFromEbay(orderId);
      throw new EbayWithdrawnError('Zakázka během vystavování změnila stav, inzerát se stahuje. Zkontrolujte eBay.', 409);
    }
    return { listingId, offerId, env: ebayEnv() };
  } catch (err) {
    if (err instanceof EbayWithdrawnError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.zakazka.update({ where: { id: orderId }, data: { ebay_stav: 'ERROR', ebay_chyba: msg.slice(0, 500) } });
    await recordOrderEvent(orderId, 'EBAY_FAILED', null, null, { error: msg.slice(0, 500), env: ebayEnv() });
    throw err instanceof EbayError ? err : new EbayError(msg, 502);
  }
}

/** Stažení inzerátu (withdrawOffer). Vrací true, když eBay potvrdil. */
export async function withdrawFromEbay(orderId: number): Promise<boolean> {
  const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
  if (!order?.ebay_offer_id || order.ebay_stav !== 'PUBLISHED') return false;
  try {
    await api('POST', `/sell/inventory/v1/offer/${encodeURIComponent(order.ebay_offer_id)}/withdraw`);
    // „Prodáno a staženo" jen u skutečně prodané zakázky; jinak je to obyčejné stažení inzerátu.
    const sold = isSoldState(order.stav);
    await prisma.zakazka.update({
      where: { id: orderId },
      data: { ebay_stav: 'ENDED', ebay_chyba: null, ebayItemId: null, listingStatus: sold ? 'SOLD_DELISTED' : 'UNLISTED', ...(sold ? {} : { listedAt: null }) },
    });
    await recordOrderEvent(orderId, 'EBAY_WITHDRAWN', null, null, { listingId: order.ebayItemId, offerId: order.ebay_offer_id, env: ebayEnv() });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.zakazka.update({ where: { id: orderId }, data: { ebay_chyba: `Stažení selhalo: ${msg}`.slice(0, 500) } });
    return false;
  }
}

// ── Browse API (aktivní nabídky jiných prodejců) — token aplikace, ne účtu ─────────────────────
let appTokenCache: { token: string; until: number } | null = null;

/** Token aplikace (client_credentials, jen čtení veřejných nabídek). Drží se v paměti, nikam se neukládá. */
export async function applicationToken(): Promise<string> {
  if (appTokenCache && Date.now() < appTokenCache.until) return appTokenCache.token;
  const t = await tokenRequest({ grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope' });
  appTokenCache = { token: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000 };
  return t.access_token;
}

export type BrowseItem = {
  itemId: string; legacyItemId?: string; title: string; itemWebUrl: string;
  price?: { value: string; currency: string }; condition?: string; conditionId?: string;
  seller?: { username?: string; feedbackScore?: number; feedbackPercentage?: string };
  itemLocation?: { country?: string };
  buyingOptions?: string[]; currentBidPrice?: { value: string; currency: string }; bidCount?: number;
  shippingOptions?: { shippingCostType?: string; shippingCost?: { value: string; currency: string } }[];
  image?: { imageUrl?: string }; additionalImages?: { imageUrl?: string }[];
  itemEndDate?: string; itemCreationDate?: string; shortDescription?: string;
};

/**
 * item_summary/search — vrací inzerované (ne prodejní) ceny.
 * `deliveryCountry` = poštovné se spočítá pro doručení do této země (hlavička X-EBAY-C-ENDUSERCTX).
 */
export async function browseSearch(q: string, opts: { marketplace?: string; categoryId?: string; limit?: number; offset?: number; filter?: string; deliveryCountry?: string } = {}) {
  const params = new URLSearchParams({
    q, category_ids: opts.categoryId || '31387', limit: String(opts.limit ?? 100),
    filter: opts.filter ?? 'conditions:{USED},buyingOptions:{FIXED_PRICE|AUCTION}',
  });
  if (opts.offset) params.set('offset', String(opts.offset));
  const headers: Record<string, string> = { Authorization: `Bearer ${await applicationToken()}`, 'X-EBAY-C-MARKETPLACE-ID': opts.marketplace || 'EBAY_DE', 'Accept-Language': 'de-DE' };
  if (opts.deliveryCountry) headers['X-EBAY-C-ENDUSERCTX'] = `contextualLocation=country%3D${encodeURIComponent(opts.deliveryCountry)}`;
  const res = await fetch(`${apiBase()}/buy/browse/v1/item_summary/search?${params}`, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({})) as { total?: number; itemSummaries?: BrowseItem[]; errors?: { message?: string }[] };
  if (!res.ok) throw new EbayError(`eBay hledání selhalo: ${data.errors?.[0]?.message || res.status}`, 502);
  return { total: data.total ?? 0, items: data.itemSummaries ?? [] };
}
