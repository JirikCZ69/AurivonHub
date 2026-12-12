"""
HTTP + SSE rozhraní měřicího jádra (jen 127.0.0.1:8302, klíč x-aurivon-agent-key, bez Origin).
Kontrakt: ../API.md. Spuštění: python -m tg_engine.server
"""
from __future__ import annotations

import hmac
import json
import logging
import logging.handlers
import os
import queue
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import numpy as np

from . import recordings
from .dsp import STANDARD_BPH
from .engine import DATA_DIR, Engine, SettingsError

HOST, PORT = "127.0.0.1", 8302
HUB_ENV = Path(__file__).resolve().parents[2] / ".env.local"
MAX_BODY = 16 * 1024
log = logging.getLogger("tg_engine")


def load_key() -> str:
    k = os.environ.get("HUB_AGENT_KEY", "").strip()
    if k:
        return k
    try:
        for line in HUB_ENV.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*HUB_AGENT_KEY\s*=\s*(.*)\s*$", line)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


class _Enc(json.JSONEncoder):
    def default(self, o):
        if isinstance(o, (np.floating,)):
            return float(o)
        if isinstance(o, (np.integer,)):
            return int(o)
        if isinstance(o, np.bool_):
            return bool(o)
        if isinstance(o, np.ndarray):
            return o.tolist()
        return super().default(o)


def dumps(o) -> bytes:
    return json.dumps(o, cls=_Enc, ensure_ascii=False, allow_nan=False).encode("utf-8")


def make_handler(engine: Engine, key: str):
    class H(BaseHTTPRequestHandler):
        server_version = "AurivonTG/1.0"
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # tichý log, jen chyby
            pass

        # ── pomocné ─────────────────────────────────────────────────────────
        def _send(self, code: int, body: bytes, ctype="application/json; charset=utf-8", extra=None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, code: int, obj):
            self._send(code, dumps(obj))

        def _err(self, code: int, msg: str):
            self._json(code, {"error": msg})

        def _auth(self) -> bool:
            if self.headers.get("Origin"):
                self._err(403, "Přímý přístup z prohlížeče není povolen.")
                return False
            got = self.headers.get("x-aurivon-agent-key", "")
            if not key or not hmac.compare_digest(got.encode(), key.encode()):
                self._err(401, "Neplatný klíč.")
                return False
            engine.touch()
            return True

        def _body(self) -> dict:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_BODY:
                raise ValueError("Příliš velký požadavek.")
            raw = self.rfile.read(n) if n else b""
            if not raw.strip():
                return {}
            obj = json.loads(raw.decode("utf-8"))
            if not isinstance(obj, dict):
                raise ValueError("Tělo musí být objekt.")
            return obj

        def _path(self) -> list:
            p = urlsplit(self.path).path
            return [unquote(s) for s in p.strip("/").split("/") if s]

        # ── metody ──────────────────────────────────────────────────────────
        def do_GET(self):
            if not self._auth():
                return
            p = self._path()
            try:
                if p == ["status"]:
                    return self._json(200, engine.status())
                if p == ["stream"]:
                    return self._stream()
                if p == ["recordings"]:
                    return self._json(200, recordings.listing())
                if len(p) == 2 and p[0] == "recordings":
                    return self._wav(p[1])
                return self._err(404, "Neznámá cesta.")
            except Exception as e:  # noqa: BLE001
                log.exception("GET %s", self.path)
                return self._err(500, str(e))

        def do_POST(self):
            if not self._auth():
                return
            p = self._path()
            try:
                body = self._body()
            except ValueError as e:
                return self._err(400, str(e))
            try:
                if p == ["start"]:
                    engine.start()
                    return self._json(200, engine.status())
                if p == ["stop"]:
                    engine.stop()
                    return self._json(200, engine.status())
                if p == ["reset"]:
                    engine.reset()
                    return self._json(200, engine.status())
                if p == ["settings"]:
                    engine.apply_settings(body)
                    return self._json(200, engine.status())
                if p == ["capture"]:
                    secs = float(body.get("seconds", 20))
                    settle = float(body.get("settleSeconds", 5))
                    if not (5 <= secs <= 120 and 0 <= settle <= 30):
                        return self._err(400, "Měření 5–120 s, ustálení 0–30 s.")
                    engine.start_capture(secs, settle)
                    return self._json(200, {"ok": True})
                if p == ["capture", "cancel"]:
                    engine.cancel_capture()
                    return self._json(200, {"ok": True})
                if p == ["record", "start"]:
                    oid = body.get("orderId")
                    if oid is not None and (not isinstance(oid, int) or oid <= 0):
                        return self._err(400, "Neplatná zakázka.")
                    return self._json(200, engine.start_recording(oid, float(body.get("seconds", 60))))
                if p == ["record", "stop"]:
                    return self._json(200, engine.stop_recording())
                if len(p) == 3 and p[0] == "recordings" and p[2] == "analyze":
                    la = body.get("liftAngle")
                    bph = body.get("bph")
                    if la is not None and not (isinstance(la, (int, float)) and 28 <= la <= 72):
                        return self._err(400, "Zdvihový úhel 28–72°.")
                    if bph is not None and bph != "auto" and bph not in STANDARD_BPH:
                        return self._err(400, "Neplatné BPH.")
                    return self._json(200, recordings.analyze(p[1], la, bph, engine.settings))
                return self._err(404, "Neznámá cesta.")
            except SettingsError as e:
                return self._err(400, str(e))
            except (RuntimeError, ValueError) as e:
                return self._err(409, str(e))
            except FileNotFoundError:
                return self._err(404, "Nahrávka neexistuje.")
            except Exception as e:  # noqa: BLE001
                log.exception("POST %s", self.path)
                return self._err(500, f"Chyba jádra: {e}")

        def do_DELETE(self):
            if not self._auth():
                return
            p = self._path()
            try:
                if len(p) == 2 and p[0] == "recordings":
                    recordings.delete(p[1])
                    return self._json(200, {"ok": True})
                return self._err(404, "Neznámá cesta.")
            except ValueError as e:
                return self._err(400, str(e))

        # ── přenosy ─────────────────────────────────────────────────────────
        def _wav(self, name: str):
            try:
                path = recordings.path_of(name)
            except ValueError as e:
                return self._err(400, str(e))
            if not path.exists():
                return self._err(404, "Nahrávka neexistuje.")
            data = path.read_bytes()
            rng = self.headers.get("Range")
            m = re.match(r"bytes=(\d*)-(\d*)$", rng or "")
            if m and (m.group(1) or m.group(2)):
                size = len(data)
                if m.group(1):
                    a = int(m.group(1))
                    b = int(m.group(2)) if m.group(2) else size - 1
                else:
                    a, b = max(0, size - int(m.group(2))), size - 1
                if a >= size or a > b:
                    return self._send(416, b"", "audio/wav", {"Content-Range": f"bytes */{size}"})
                b = min(b, size - 1)
                return self._send(206, data[a:b + 1], "audio/wav",
                                  {"Content-Range": f"bytes {a}-{b}/{size}", "Accept-Ranges": "bytes"})
            return self._send(200, data, "audio/wav", {"Accept-Ranges": "bytes"})

        def _stream(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            q = engine.subscribe()
            try:
                self.wfile.write(b"retry: 2000\n\n")
                self.wfile.flush()
                while True:
                    try:
                        ev, data = q.get(timeout=15)
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
                        continue
                    chunk = [(ev, data)]
                    while len(chunk) < 50:
                        try:
                            chunk.append(q.get_nowait())
                        except queue.Empty:
                            break
                    buf = b"".join(b"event: " + e.encode() + b"\ndata: " + dumps(d) + b"\n\n" for e, d in chunk)
                    self.wfile.write(buf)
                    self.wfile.flush()
                    engine.touch()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass
            finally:
                engine.unsubscribe(q)

    return H


def setup_logging() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    h = logging.handlers.RotatingFileHandler(DATA_DIR / "tg_engine.log", maxBytes=1_000_000, backupCount=3,
                                             encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(h)
    log.setLevel(logging.INFO)
    if sys.stderr is not None:
        s = logging.StreamHandler()
        s.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        log.addHandler(s)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def main() -> None:
    setup_logging()
    key = load_key()
    if not key:
        log.error("HUB_AGENT_KEY nenalezen — jádro by nikoho nepustilo.")
        sys.exit(2)
    engine = Engine()
    srv = Server((HOST, PORT), make_handler(engine, key))
    log.info("TG engine on http://%s:%d", HOST, PORT)
    try:
        srv.serve_forever(poll_interval=0.5)
    finally:
        engine.stop()


if __name__ == "__main__":
    main()
