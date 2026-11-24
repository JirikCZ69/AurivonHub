import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import {
  SESSION_COOKIE, createSessionToken, isRequestAuthorized, loginThrottle, registerLoginFailure, setSessionsValidFrom, verifySessionToken,
} from '@/lib/auth';
import { clientIp } from '@/lib/clientIp';
import { newTrackingToken } from '@/lib/trackingToken';
import { OrderUpdateSchema } from '@/lib/zodSchemas';
import { GET as ebayCallback } from '@/app/api/settings/ebay/callback/route';

const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${path}`, { headers });

describe('proxy', () => {
  it.each(['/api/orders/8.png', '/api/parts/1.svg', '/api/x/y.webp', '/api/settings/ai'])('%s bez přihlášení vrací 401', path => {
    expect(proxy(req(path)).status).toBe(401);
  });
  it.each(['/orders/5.png', '/dashboard', '/track.html'])('%s bez přihlášení vede na login', path => {
    expect(proxy(req(path)).status).toBe(307);
  });
  it.each(['/login', '/logo.png', '/icon-512.png', '/track/abc', '/api/track/abc'])('%s je veřejné', path => {
    expect(proxy(req(path)).headers.get('x-middleware-next')).toBe('1');
  });
  it('agent klíč pouští timegrapher', () => {
    expect(proxy(req('/api/agent/timegrapher', { 'x-aurivon-agent-key': 'testovaci-agent-klic' })).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(req('/api/agent/timegrapher', { 'x-aurivon-agent-key': 'spatny' })).status).toBe(401);
  });
});

describe('přihlášení', () => {
  beforeEach(() => setSessionsValidFrom(0));
  it('po změně hesla starší přihlášení neplatí', () => {
    const token = createSessionToken(1);
    expect(verifySessionToken(token)).toEqual({ uid: 1 });
    setSessionsValidFrom(Math.floor(Date.now() / 1000) + 5);
    expect(verifySessionToken(token)).toBeNull();
  });
  it('poškozená cookie je nepřihlášeno, ne chyba', () => {
    expect(isRequestAuthorized(new Request('http://x', { headers: { cookie: `${SESSION_COOKIE}=%E0%A4%A` } }))).toBe(false);
  });
  it('pokusy z internetu nezablokují přihlášení z dílny', () => {
    for (let i = 0; i < 60; i++) registerLoginFailure(`cf:${i}`);
    expect(loginThrottle('cf:nova').blocked).toBe(true);
    expect(loginThrottle('lan:nova').blocked).toBe(false);
  });
  it('limit platí pro adresu i celkem', () => {
    for (let i = 0; i < 5; i++) registerLoginFailure('a');
    expect(loginThrottle('a').blocked).toBe(true);
    expect(loginThrottle('b').blocked).toBe(false);
    for (let i = 0; i < 45; i++) registerLoginFailure(`ip-${i}`);
    expect(loginThrottle('b').blocked).toBe(true);
  });
  it('adresu nejde podvrhnout první položkou x-forwarded-for', () => {
    const a = clientIp(new Request('http://x', { headers: { 'x-forwarded-for': '1.1.1.1, 9.9.9.9' } }));
    const b = clientIp(new Request('http://x', { headers: { 'x-forwarded-for': '2.2.2.2, 9.9.9.9' } }));
    expect(a).toBe(b);
  });
});

it('sledovací token má 128 bitů', () => expect(newTrackingToken()).toMatch(/^[a-f0-9]{32}$/));

it('úprava zakázky nepřijme záporné ceny ani vlastní token, rok se ale uloží', () => {
  expect(OrderUpdateSchema.safeParse({ cena_odhad: -1 }).success).toBe(false);
  expect(OrderUpdateSchema.parse({ trackingToken: 'abc', eshop_rok: 'cca 1970' })).toEqual({ eshop_rok: 'cca 1970' });
});

it('eBay callback bez cookie se neodbaví', async () => {
  await expect(ebayCallback(new Request('http://localhost/api/settings/ebay/callback?code=x&state=y'))
    .then(r => r.headers.get('location'), () => 'chyba')).resolves.not.toContain('ebay=ok');
});
