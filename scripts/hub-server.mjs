/**
 * Hub: Next.js za hranicí z src/lib/publicGate.mjs. Nahrazuje `next start -H 0.0.0.0`.
 *  - naslouchá jen na 127.0.0.1, ::1 a na adresách Tailscale (nikdy na domácí síti),
 *  - každý požadavek posoudí dřív, než se k němu dostane Next.js,
 *  - spustí samostatný proces public-gate.mjs (127.0.0.1:3010) pro Cloudflare tunel.
 * Použití: node scripts/hub-server.mjs
 *   PORT (3000), GATE_PORT (3010, 0 = bránu nespustit), HUB_LISTEN=127.0.0.1 (jen tyto adresy)
 */
import { fork } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORBIDDEN_HEADERS, isCrossSiteWrite, isPrivateRequest, isTrustedAddress, publicBodyAllowed, publicTarget, send404, stripPublicHeaders } from '../src/lib/publicGate.mjs';
import { trackAssets } from '../src/lib/trackAssets.mjs';

const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(dir);
process.env.NODE_ENV = 'production';
const port = Number(process.env.PORT || 3000);
const gatePort = Number(process.env.GATE_PORT ?? 3010);

const { default: next } = await import('next');
const app = next({ dev: false, dir, hostname: 'localhost', port });
await app.prepare();
const handle = app.getRequestHandler();
const isTrackAsset = trackAssets(dir);

function onRequest(req, res) {
  try {
    const remote = req.socket.remoteAddress ?? '';
    if (!isPrivateRequest(req.headers, remote)) {
      const target = publicTarget(req.method, req.url, isTrackAsset);
      if (!target || !publicBodyAllowed(req.method, req.headers)) return send404(res, req.method === 'HEAD');
      stripPublicHeaders(req.headers);
      req.url = target;
    } else {
      for (const h of FORBIDDEN_HEADERS) delete req.headers[h];
      if (isCrossSiteWrite(req.method, req.headers)) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }); return res.end('Odmítnuto'); }
    }
    req.headers['x-forwarded-for'] ??= remote;
    handle(req, res).catch(err => {
      console.error('[server]', err instanceof Error ? err.message : err);
      if (!res.headersSent) { res.writeHead(500); res.end('Chyba serveru'); } else res.destroy();
    });
  } catch (err) {
    console.error('[server]', err instanceof Error ? err.message : err);
    res.destroy();
  }
}

const open = new Map();
function wanted() {
  if (process.env.HUB_LISTEN) return process.env.HUB_LISTEN.split(',');
  const tailscale = Object.values(os.networkInterfaces()).flat().map(i => i.address)
    .filter(a => isTrustedAddress(a) && !a.startsWith('127.') && a !== '::1');
  return ['127.0.0.1', '::1', ...tailscale];
}

/** Tailscale může naběhnout později nebo změnit adresu, proto kontrola každých 10 s. */
function syncListeners() {
  const want = new Set(wanted());
  for (const [addr, srv] of open) {
    if (want.has(addr)) continue;
    srv.close();
    srv.closeAllConnections();
    open.delete(addr);
  }
  for (const addr of want) {
    if (open.has(addr)) continue;
    const srv = http.createServer({ maxHeaderSize: 16384 }, onRequest);
    srv.headersTimeout = 20_000;
    srv.requestTimeout = 0; // velké nahrávky z iPhonu; tělo si hlídají route
    srv.on('upgrade', (_req, socket) => socket.destroy());
    srv.on('clientError', (_err, socket) => socket.destroy());
    srv.on('error', err => {
      open.delete(addr);
      console.error(`[server] ${addr}:${port} ${err.code}`);
      if (addr === '127.0.0.1') process.exit(1); // hub-service.ps1 zkusí start znovu
    });
    srv.listen({ host: addr, port, ipv6Only: true }, () => console.log(`[server] naslouchá ${addr}:${port}`));
    open.set(addr, srv);
  }
}
syncListeners();
setInterval(syncListeners, 10_000);

if (gatePort) {
  const startGate = () => {
    // Brána nedostane proměnné prostředí Hubu (klíče).
    const child = fork(path.join(dir, 'scripts', 'public-gate.mjs'), {
      env: { GATE_PORT: String(gatePort), HUB_PORT: String(port), SystemRoot: process.env.SystemRoot },
    });
    child.on('exit', () => setTimeout(startGate, 5_000));
  };
  startGate();
}
