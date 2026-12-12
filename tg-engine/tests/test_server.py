"""Rozhraní jádra: přístup, validace, živé zpracování (bez skutečné zvukovky)."""
import json
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tg_engine import engine as eng  # noqa: E402
from tg_engine import recordings, server  # noqa: E402
from tg_engine.dsp import Analyzer  # noqa: E402
from tg_engine.sim import SimParams, simulate  # noqa: E402

KEY = "test-key-123"


@pytest.fixture()
def srv(tmp_path, monkeypatch):
    monkeypatch.setattr(eng, "SETTINGS_FILE", tmp_path / "s.json")
    monkeypatch.setattr(recordings, "DIR", tmp_path / "rec")
    e = eng.Engine()
    e.devices = lambda: [{"id": 3, "name": "Test mic", "hostApi": "Windows WASAPI", "defaultSampleRate": 48000}]
    s = server.Server(("127.0.0.1", 0), server.make_handler(e, KEY))
    th = threading.Thread(target=s.serve_forever, daemon=True)
    th.start()
    yield e, f"http://127.0.0.1:{s.server_address[1]}"
    e.running = False
    s.shutdown()


def call(base, path, method="GET", body=None, key=KEY, headers=None):
    h = {"Content-Type": "application/json"}
    if key:
        h["x-aurivon-agent-key"] = key
    h.update(headers or {})
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read() or b"null")


def test_auth_required(srv):
    e, base = srv
    assert call(base, "/status", key=None)[0] == 401
    assert call(base, "/status", key="wrong")[0] == 401
    assert call(base, "/status", headers={"Origin": "http://evil.example"})[0] == 403
    code, st = call(base, "/status")
    assert code == 200 and st["listening"] is False and st["settings"]["liftAngle"] == 52.0


def test_settings_validation(srv):
    e, base = srv
    assert call(base, "/settings", "POST", {"liftAngle": 90})[0] == 400
    assert call(base, "/settings", "POST", {"bph": 12345})[0] == 400
    assert call(base, "/settings", "POST", {"deviceId": 99})[0] == 400
    assert call(base, "/settings", "POST", {"nonsense": 1})[0] == 400
    code, st = call(base, "/settings", "POST", {"liftAngle": 49.5, "bph": 21600, "avgSeconds": 16, "deviceId": 3})
    assert code == 200 and st["settings"]["liftAngle"] == 49.5 and st["settings"]["bph"] == 21600


def test_paths_and_errors(srv):
    e, base = srv
    assert call(base, "/nope")[0] == 404
    assert call(base, "/recordings/..%5C..%5Cx.wav")[0] in (400, 404)
    assert call(base, "/recordings/evil.exe")[0] == 400
    assert call(base, "/capture", "POST", {"seconds": 20})[0] == 409     # nejdřív poslech
    assert call(base, "/record/start", "POST", {"orderId": -1})[0] == 400
    assert call(base, "/recordings")[1] == []


def test_live_pipeline_and_capture(srv):
    """Zvuk se vloží rovnou do fronty jádra (místo mikrofonu) → stav, údery, osciloskop, poloha."""
    e, base = srv
    p = SimParams(seconds=26, seed=4, bph=28800, amplitude_deg=270, rate_spd=6, beat_error_ms=0.4, sr=48000)
    x, _ = simulate(p)
    e.sr, e.device = p.sr, {"id": 3, "name": "Test mic", "hostApi": "Windows WASAPI"}
    e.an = Analyzer(p.sr, eng.to_dsp(e.settings))
    e.running = True
    e.worker = threading.Thread(target=e._run, daemon=True)
    e.worker.start()
    q = e.subscribe()
    blk = p.sr // 50
    got = {"state": [], "beats": 0, "scope": 0, "history": 0}
    captured = None
    for i in range(0, len(x), blk):
        e.q.put(x[i:i + blk].copy())
        if i == 10 * p.sr:
            assert call(base, "/capture", "POST", {"seconds": 8, "settleSeconds": 1})[0] == 200
        if i % (blk * 25) == 0:
            time.sleep(0.03)          # nech vlákno zpracovat (simulace reálného času, zrychleně)
    deadline = time.time() + 20
    while time.time() < deadline:
        try:
            ev, d = q.get(timeout=1)
        except Exception:  # noqa: BLE001
            if e.q.empty():
                break
            continue
        if ev == "state":
            got["state"].append(d)
            if d.get("capture") and d["capture"]["phase"] == "done":
                captured = d["capture"]["result"]
        elif ev == "beats":
            got["beats"] += len(d["beats"])
        else:
            got[ev] = got.get(ev, 0) + 1
    last = [s for s in got["state"] if s.get("rate") is not None][-1]
    assert last["status"] == "locked" and last["bph"] == 28800
    assert abs(last["rate"] - 6) < 0.5 and abs(last["amplitude"] - 270) < 5
    assert got["beats"] > 150 and got["scope"] > 0 and got["history"] > 0
    assert captured is not None and abs(captured["rate"] - 6) < 0.5 and abs(captured["amplitude"] - 270) < 5
    # nahrávka: z paměti posledních 10 s
    code, r = call(base, "/record/start", "POST", {"orderId": 36, "seconds": 5})
    assert code == 200 and r["file"].endswith("_z36.wav")
    code, r = call(base, "/record/stop", "POST", {})
    assert code == 200
    for _ in range(100):
        lst = call(base, "/recordings")[1]
        if lst and lst[0]["result"]:
            break
        time.sleep(0.1)
    assert lst[0]["orderId"] == 36 and lst[0]["seconds"] >= 9
    code, a = call(base, f"/recordings/{lst[0]['file']}/analyze", "POST", {})
    assert code == 200 and abs(a["result"]["rate"] - 6) < 1.0 and a["scope"]["tic"]
    req = urllib.request.Request(base + f"/recordings/{lst[0]['file']}", headers={"x-aurivon-agent-key": KEY, "Range": "bytes=0-43"})
    with urllib.request.urlopen(req) as resp:
        assert resp.status == 206 and resp.read(4) == b"RIFF"
    assert call(base, f"/recordings/{lst[0]['file']}", "DELETE")[0] == 200
    assert call(base, "/recordings")[1] == []
