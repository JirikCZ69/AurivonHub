import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { isPrivateRequest, isTrustedAddress, isTrustedHost, publicBodyAllowed, publicTarget, stripPublicHeaders } from '@/lib/publicGate.mjs';

const T = 'a'.repeat(32);
const KEY = { 'x-aurivon-agent-key': 'testovaci-agent-klic' };
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${path}`, { headers });

describe('hranice internet / Hub', () => {
  it.each(['/', '/login', '/LOGIN', '//login', '/login/', '/%6cogin', '/track', '/track/', `/track/${T}/`, `/track/${T}x`, `/track/${T}%00`, '/track/../login', '/track/..;/login',
    '/api/orders', '/API/orders', '/api/auth/login', '/settings', '/_next/image?url=/a', '/_next/static/../../login', '/_next/static/chunks/..js/../../x.js', '/uploads/a.jpg', '/manifest.json',
    '/inventory.json', '/api/media/public/0', '/api/media/public/a', '/api/media/public/x/1', '/api/media/video?id=1', `/api/track/${T}/photo/../1`, `/api/track/${T}/photo/d1`,
    'http://localhost/login', '*', '', '/admin', '/.env', `/track/${'a'.repeat(3000)}`])('%s není veřejné', p => {
    expect(publicTarget('GET', p)).toBeNull();
  });
  it.each([`/track/${T}`, `/api/track/${T}`, `/api/track/${T}/protocol?lang=en`, `/api/track/${T}/photo/12`, '/api/media/public/5?exp=1&sig=x', '/api/media/public/photo-full/5?exp=1&sig=x', '/favicon.ico'])('%s je veřejné', p => {
    expect(publicTarget('GET', p)).toBe(p);
  });
  it('neznámé parametry se zahodí a metody jsou omezené', () => {
    expect(publicTarget('GET', `/track/${T}?_rsc=1&next=/login`)).toBe(`/track/${T}`);
    for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'POST']) expect(publicTarget(m, `/track/${T}`)).toBeNull();
    expect(publicTarget('POST', `/api/track/${T}/offer`)).toBe(`/api/track/${T}/offer`);
    expect(publicTarget('GET', `/api/track/${T}/offer`)).toBeNull();
    expect(publicTarget('GET', '/_next/static/chunks/a.js', () => false)).toBeNull();
  });
  it('soukromý je jen požadavek z tohoto PC nebo Tailscale', () => {
    const ok = { host: 'localhost:3000' };
    expect(isPrivateRequest(ok, '127.0.0.1')).toBe(true);
    expect(isPrivateRequest(ok, '::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateRequest({ host: '100.88.120.13:3000' }, '100.64.1.2')).toBe(true);
    expect(isPrivateRequest({ host: 'pc.tail876b3f.ts.net:3000' }, '100.64.1.2')).toBe(true);
    for (const ip of ['192.168.1.20', '', '100.128.0.1', '8.8.8.8']) expect(isPrivateRequest(ok, ip)).toBe(false);
    expect(isPrivateRequest({ ...ok, 'x-forwarded-for': '127.0.0.1' }, '127.0.0.1')).toBe(false);
    for (const h of ['cf-ray', 'CF-Connecting-IP', 'cdn-loop', 'tailscale-funnel-request', 'forwarded', 'via', 'x-real-ip', 'x-original-url', 'x-aurivon-public']) {
      expect(isPrivateRequest({ ...ok, [h]: '1' }, '127.0.0.1')).toBe(false);
    }
    for (const host of [undefined, '', 'evil.com', 'localhost.evil.com', 'localhost@evil.com', '127.0.0.1.evil.com', '192.168.1.10:3000', 'x.tailabc.ts.net.evil.com', 'localhost, evil.com', 'evil.com\\localhost']) {
      expect(isTrustedHost(host)).toBe(false);
    }
    for (const ip of ['', 'x', '10.0.0.1', '8.8.8.8', '2001:db8::1', 'fd00::1']) expect(isTrustedAddress(ip)).toBe(false);
  });
  it('cookie, klíče ani vnitřní hlavičky neprojdou', () => {
    const h: Record<string, unknown> = { cookie: 'a', authorization: 'b', 'x-aurivon-agent-key': 'c', rsc: '1', 'next-action': 'x', 'x-middleware-subrequest': 'x', accept: '*/*', host: 'h' };
    stripPublicHeaders(h);
    expect(Object.keys(h).sort()).toEqual(['accept', 'host', 'x-aurivon-public']);
  });
  it('tělo jen s malou udanou délkou', () => {
    expect(publicBodyAllowed('POST', { 'content-length': '500' })).toBe(true);
    for (const h of [{}, { 'content-length': '20000' }, { 'content-length': '-1' }, { 'transfer-encoding': 'chunked' }, { 'content-length': '5', 'transfer-encoding': 'chunked' }]) {
      expect(publicBodyAllowed('POST', h)).toBe(false);
    }
    expect(publicBodyAllowed('GET', { 'content-length': '5' })).toBe(false);
  });
});

describe('proxy', () => {
  const local = { host: 'localhost:3000' };
  it.each(['/api/orders/8.png', '/api/parts/1.svg', '/api/x/y.webp', '/api/settings/ai', '/api/auth/password', '/api/auth/neco'])('%s bez přihlášení vrací 401', path => {
    expect(proxy(req(path, local)).status).toBe(401);
  });
  it.each(['/orders/5.png', '/dashboard', '/track.html', '/uploads/orders/1/a.jpg', '/_next/image', '/inventory.json'])('%s bez přihlášení vede na login', path => {
    expect(proxy(req(path, local)).status).toBe(307);
  });
  it.each(['/login', '/logo.png', '/icon-512.png', '/track/abc', '/api/track/abc'])('%s je doma dostupné', path => {
    expect(proxy(req(path, local)).headers.get('x-middleware-next')).toBe('1');
  });
  it('agent klíč pouští timegrapher', () => {
    expect(proxy(req('/api/agent/timegrapher', { ...local, ...KEY })).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(req('/api/agent/timegrapher', { ...local, 'x-aurivon-agent-key': 'spatny' })).status).toBe(401);
  });
  it.each<Record<string, string>>([{}, { host: 'track.aurivon.cz' }, { ...local, 'cf-ray': 'x' }, { ...local, 'x-forwarded-for': '8.8.8.8' }, { ...local, 'x-aurivon-public': '1' }, { ...local, 'x-forwarded-host': 'track.aurivon.cz' }])('z internetu (%o) je Hub 404 i s klíčem', h => {
    for (const path of ['/', '/login', '/api/orders', '/api/auth/login', '/settings', '/uploads/a.jpg']) expect(proxy(req(path, { ...h, ...KEY })).status).toBe(404);
    expect(proxy(req(`/track/${T}`, h)).headers.get('x-middleware-next')).toBe('1');
  });
  it('změnu z cizí stránky odmítne', () => {
    const post = (headers: Record<string, string>) => proxy(new NextRequest('http://localhost:3000/api/parts', { method: 'POST', headers: { ...local, ...KEY, ...headers } }));
    expect(post({ origin: 'http://localhost:8080' }).status).toBe(403);
    expect(post({ 'sec-fetch-site': 'same-site' }).status).toBe(403);
    expect(post({ origin: 'null' }).status).toBe(403);
    expect(post({ origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' }).status).toBe(200);
    expect(post({}).status).toBe(200);
  });
});
