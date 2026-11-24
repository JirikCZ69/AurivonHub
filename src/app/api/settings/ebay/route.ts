import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { EBAY_STATE_COOKIE, authorizeUrl, createLocation, disconnectEbay, EbayError, exchangeCode, fetchAccountSetup, getEbayStatus, MARKETPLACES, saveEbaySettings } from '@/lib/ebay';

export const dynamic = 'force-dynamic';

function fail(err: unknown) {
  if (err instanceof EbayError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error('[eBay settings]', err);
  return NextResponse.json({ error: 'Nastavení eBay se nepodařilo uložit' }, { status: 500 });
}

/** Stav napojení (bez tajných údajů). */
export async function GET() {
  try {
    return NextResponse.json({ status: await getEbayStatus(), marketplaces: MARKETPLACES }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) { return fail(err); }
}

/**
 * settings — uloží marketplace, kategorii, lokaci a ID business policies
 * connect  — vrátí odkaz na souhlas na eBay (OAuth)
 * code     — vložená adresa / kód z návratu po souhlasu → výměna za tokeny
 * setup    — načte policies a lokace z účtu (k výběru v Nastavení)
 * disconnect
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  try {
    switch (body.action) {
      case 'settings':
        await saveEbaySettings(body as never);
        return NextResponse.json({ status: await getEbayStatus() });
      case 'connect':
      {
        const state = crypto.randomBytes(16).toString('hex');
        const res = NextResponse.json({ url: authorizeUrl(state) });
        // Návrat ze souhlasu se přijme jen v prohlížeči, který propojení zahájil (viz callback).
        res.cookies.set(EBAY_STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', path: '/api/settings/ebay', maxAge: 15 * 60 });
        return res;
      }
      case 'code': {
        const raw = String(body.code || '').trim();
        let code = raw;
        if (/^https?:\/\//i.test(raw)) {
          try { code = new URL(raw).searchParams.get('code') || ''; } catch { code = ''; }
        }
        if (!code) return NextResponse.json({ error: 'V adrese není kód (parametr code=…). Zkopírujte celou adresu stránky po souhlasu.' }, { status: 400 });
        await exchangeCode(code);
        return NextResponse.json({ status: await getEbayStatus() });
      }
      case 'location': {
        const st = await getEbayStatus();
        if (!st.connected) return NextResponse.json({ error: 'Nejdřív propojte účet eBay' }, { status: 409 });
        const key = await createLocation({ city: String(body.city || ''), postalCode: String(body.postalCode || ''), country: String(body.country || 'CZ') });
        return NextResponse.json({ ok: true, key, status: await getEbayStatus() });
      }
      case 'setup': {
        const st = await getEbayStatus();
        if (!st.connected) return NextResponse.json({ error: 'Nejdřív propojte účet eBay' }, { status: 409 });
        const m = String(body.marketplaceId || st.settings.marketplaceId || '');
        if (!MARKETPLACES[m]) return NextResponse.json({ error: 'Vyberte marketplace' }, { status: 400 });
        return NextResponse.json(await fetchAccountSetup(m));
      }
      case 'disconnect':
        await disconnectEbay();
        return NextResponse.json({ status: await getEbayStatus() });
      default:
        return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
    }
  } catch (err) { return fail(err); }
}
