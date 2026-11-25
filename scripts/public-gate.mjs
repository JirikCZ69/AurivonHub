/**
 * Samostatná brána pro Cloudflare tunel: 127.0.0.1:3010 → Hub 127.0.0.1:3000, jen povolené cesty.
 * Nemá přístup k databázi ani k tajemstvím (nedostane proměnné prostředí Hubu).
 * Každý požadavek označí x-aurivon-public, takže ho Hub nikdy nebere jako domácí.
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicBodyAllowed, publicTarget, send404, stripPublicHeaders } from '../src/lib/publicGate.mjs';
import { trackAssets } from '../src/lib/trackAssets.mjs';

const gatePort = Number(process.env.GATE_PORT || 3010);
const hubPort = Number(process.env.HUB_PORT || 3000);
const isTrackAsset = trackAssets(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const DROP = new Set(['x-powered-by', 'server', 'set-cookie', 'connection', 'keep-alive', 'transfer-encoding']);

function unavailable(res) {
  if (res.headersSent) return res.destroy();
  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60', 'Cache-Control': 'no-store' });
  res.end('Na chvíli nedostupné');
}

const server = http.createServer({ maxHeaderSize: 16384 }, (req, res) => {
  const target = publicTarget(req.method, req.url, isTrackAsset);
  if (!target || !publicBodyAllowed(req.method, req.headers)) return send404(res, req.method === 'HEAD');
  const headers = { ...req.headers };
  stripPublicHeaders(headers);
  delete headers.connection;
  const up = http.request({ host: '127.0.0.1', port: hubPort, method: req.method, path: target, headers, agent, timeout: 60_000 }, r => {
    if (r.statusCode >= 500) { r.resume(); return unavailable(res); }
    res.writeHead(r.statusCode, Object.fromEntries(Object.entries(r.headers).filter(([k]) => !DROP.has(k))));
    r.on('error', () => res.destroy());
    r.pipe(res);
  });
  up.on('timeout', () => { up.destroy(); unavailable(res); });
  up.on('error', () => unavailable(res));
  res.on('close', () => up.destroy());
  req.pipe(up);
});
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.maxConnections = 300;
server.on('upgrade', (_req, socket) => socket.destroy());
server.on('clientError', (_err, socket) => socket.destroy());
server.on('error', err => { console.error('[gate]', err.code); process.exit(1); });
server.listen({ host: '127.0.0.1', port: gatePort }, () => console.log(`[gate] naslouchá 127.0.0.1:${gatePort}`));
process.on('disconnect', () => process.exit(0)); // Hub skončil
