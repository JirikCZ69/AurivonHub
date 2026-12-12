"""
Živé měření: mikrofon → Analyzer → stav pro Hub (SSE). Jedno vlákno na zpracování, zvukový callback
jen kopíruje bloky do fronty (nikdy neblokuje).
"""
from __future__ import annotations

import json
import logging
import math
import queue
import threading
import time
from collections import deque
from dataclasses import asdict
from pathlib import Path
from typing import Any, Optional

import numpy as np

from . import recordings
from .dsp import AVG_CHOICES, FILTERS, STANDARD_BPH, Analyzer, Settings

log = logging.getLogger("tg_engine")

DATA_DIR = Path(r"C:\Aurivon\Timegrapher")
SETTINGS_FILE = DATA_DIR / "tg_engine_settings.json"
IDLE_STOP_S = 90.0
PREROLL_S = 10.0

DEFAULTS = {"deviceId": None, "bph": "auto", "liftAngle": 52.0, "avgSeconds": 8, "ampCalOffset": 0.0,
            "filter": "standard", "gainDb": 0.0, "rateCal": 0.0}


class SettingsError(ValueError):
    pass


def validate_settings(cur: dict, new: dict, devices: list) -> dict:
    out = dict(cur)
    for k, v in new.items():
        if k == "deviceId":
            if v is not None and (not isinstance(v, int) or not any(d["id"] == v for d in devices)):
                raise SettingsError("Neznámý vstup zvuku.")
        elif k == "bph":
            if v != "auto" and (not isinstance(v, int) or v not in STANDARD_BPH):
                raise SettingsError("Neplatné BPH.")
        elif k == "liftAngle":
            if not isinstance(v, (int, float)) or not 28 <= v <= 72:
                raise SettingsError("Zdvihový úhel musí být 28–72°.")
            v = float(v)
        elif k == "avgSeconds":
            if v not in AVG_CHOICES:
                raise SettingsError("Neplatné okno průměrování.")
        elif k == "ampCalOffset":
            if not isinstance(v, (int, float)) or not -40 <= v <= 40:
                raise SettingsError("Korekce amplitudy musí být −40…+40°.")
            v = float(v)
        elif k == "filter":
            if v not in FILTERS:
                raise SettingsError("Neznámý filtr.")
        elif k == "rateCal":
            if not isinstance(v, (int, float)) or not -100 <= v <= 100:
                raise SettingsError("Korekce chodu musí být −100…+100 s/d.")
            v = float(v)
        elif k == "gainDb":
            if not isinstance(v, (int, float)) or not 0 <= v <= 40:
                raise SettingsError("Zesílení musí být 0–40 dB.")
            v = float(v)
        else:
            raise SettingsError(f"Neznámé nastavení: {k}")
        out[k] = v
    return out


def to_dsp(s: dict) -> Settings:
    return Settings(bph=s["bph"], lift_angle=s["liftAngle"], avg_seconds=float(s["avgSeconds"]),
                    amp_cal_offset=s["ampCalOffset"], filter=s["filter"], gain_db=s["gainDb"],
                    rate_cal=float(s.get("rateCal", 0.0)))


def _num(v: Any, nd: int = 3) -> Any:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return round(f, nd)


class Engine:
    def __init__(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        self.settings = dict(DEFAULTS)
        try:
            saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
            self.settings.update({k: v for k, v in saved.items() if k in DEFAULTS})
        except (OSError, ValueError):
            pass
        self.lock = threading.RLock()
        self.subs: list[queue.Queue] = []
        self.stream = None
        self.sr: Optional[int] = None
        self.device: Optional[dict] = None
        self.an: Optional[Analyzer] = None
        self.q: queue.Queue = queue.Queue(maxsize=2000)
        self.worker: Optional[threading.Thread] = None
        self.running = False
        self.last_activity = time.monotonic()
        self.error: Optional[str] = None
        self.state: dict = {}
        self.history: deque = deque(maxlen=900)
        self.capture: Optional[dict] = None
        self.rec: Optional[dict] = None
        self.preroll: deque = deque()
        self.preroll_n = 0
        self._lock_seen = -1
        self._beat_sent = 0
        self._sd = None
        threading.Thread(target=self._watchdog, daemon=True, name="tg-idle").start()

    # ── zařízení ────────────────────────────────────────────────────────────
    # PortAudio/WASAPI na Windows vyžaduje, aby inicializace i otevírání proudu běžely ve STEJNÉM
    # trvalém vlákně (COM). HTTP požadavky běží každý ve svém krátkém vlákně → vše se zvukovkou
    # se posílá do jednoho vlákna „tg-audio".
    def _audio_call(self, fn, *args):
        if threading.current_thread().name == "tg-audio":
            return fn(*args)
        if getattr(self, "_aq", None) is None:
            self._aq = queue.Queue()

            def loop():
                while True:
                    f, a, rq = self._aq.get()
                    try:
                        rq.put((True, f(*a)))
                    except BaseException as e:  # noqa: BLE001
                        rq.put((False, e))
            threading.Thread(target=loop, daemon=True, name="tg-audio").start()
        rq: queue.Queue = queue.Queue()
        self._aq.put((fn, args, rq))
        ok, val = rq.get(timeout=30)
        if not ok:
            raise val
        return val

    def sd(self):
        if self._sd is None:
            import sounddevice as sd  # noqa: PLC0415 — až když je potřeba (test bez zvukovky)
            self._sd = sd
        return self._sd

    def devices(self) -> list:
        return self._audio_call(self._devices)

    def _devices(self) -> list:
        try:
            sd = self.sd()
            apis = sd.query_hostapis()
            out = []
            for i, d in enumerate(sd.query_devices()):
                if d["max_input_channels"] < 1:
                    continue
                api = apis[d["hostapi"]]["name"] if d["hostapi"] < len(apis) else ""
                out.append({"id": i, "name": d["name"], "hostApi": api,
                            "defaultSampleRate": int(d["default_samplerate"])})
            return out
        except Exception as e:  # noqa: BLE001
            log.warning("devices: %s", e)
            return []

    def _pick_device(self, devs: list) -> Optional[dict]:
        want = self.settings.get("deviceId")
        if want is not None:
            for d in devs:
                if d["id"] == want:
                    return d
        wasapi = [d for d in devs if "WASAPI" in d["hostApi"]]
        try:
            default_in = self.sd().default.device[0]
        except Exception:  # noqa: BLE001
            default_in = None
        for d in devs:
            if d["id"] == default_in and "WASAPI" in d["hostApi"]:
                return d
        if default_in is not None:
            name = next((d["name"] for d in devs if d["id"] == default_in), None)
            for d in wasapi:
                if name and d["name"].startswith(name[:20]):
                    return d
        return wasapi[0] if wasapi else (devs[0] if devs else None)

    # ── poslech ─────────────────────────────────────────────────────────────
    def start(self) -> None:
        self._audio_call(self._start)

    def _start(self) -> None:
        with self.lock:
            self.touch()
            if self.running:
                return
            sd = self.sd()
            devs = self._devices()
            dev = self._pick_device(devs)
            if dev is None:
                raise RuntimeError("Nenašel jsem žádný vstup zvuku.")
            sr = None
            for cand in (96000, 48000, dev["defaultSampleRate"], 44100):
                try:
                    sd.check_input_settings(device=dev["id"], samplerate=cand, channels=1, dtype="float32")
                    sr = int(cand)
                    break
                except Exception:  # noqa: BLE001
                    continue
            if sr is None:
                raise RuntimeError("Vstup zvuku nepodporuje žádnou použitelnou frekvenci.")
            self.sr, self.device = sr, dev
            self.an = Analyzer(sr, to_dsp(self.settings))
            self.q = queue.Queue(maxsize=2000)
            self.preroll.clear()
            self.preroll_n = 0
            self.history.clear()
            self.capture = None
            self._lock_seen = -1
            self._beat_sent = 0

            def cb(indata, frames, t, status):  # zvukové vlákno: jen kopie
                try:
                    self.q.put_nowait(indata[:, 0].copy())
                except queue.Full:
                    pass

            self.stream = sd.InputStream(device=dev["id"], samplerate=sr, channels=1, dtype="float32",
                                         blocksize=max(256, sr // 50), callback=cb)
            self.stream.start()
            self.running = True
            self.error = None
            self.worker = threading.Thread(target=self._run, daemon=True, name="tg-dsp")
            self.worker.start()
            log.info("listening on %s @ %d Hz", dev["name"], sr)

    def stop(self) -> None:
        with self.lock:
            self.running = False
            st, self.stream = self.stream, None
            if self.rec:
                self._finish_recording()
        if st is not None:
            def close():
                try:
                    st.stop()
                    st.close()
                except Exception as e:  # noqa: BLE001
                    log.warning("stop: %s", e)
            self._audio_call(close)
        self._broadcast("state", self._state_payload())
        log.info("stopped")

    def reset(self) -> None:
        with self.lock:
            if self.an is not None:
                self.an.reset()
            self.history.clear()
            self.capture = None
            self._beat_sent = 0
            self._lock_seen = None       # další zámek vždy pošle „relock" (Hub vynuluje pásku)

    def touch(self) -> None:
        self.last_activity = time.monotonic()

    def apply_settings(self, new: dict) -> None:
        with self.lock:
            merged = validate_settings(self.settings, new, self.devices())
            restart = self.running and (merged["deviceId"] != self.settings["deviceId"])
            self.settings = merged
            try:
                SETTINGS_FILE.write_text(json.dumps(self.settings, ensure_ascii=False, indent=1), encoding="utf-8")
            except OSError as e:
                log.warning("settings save: %s", e)
            if self.an is not None and not restart:
                s = to_dsp(merged)
                t_before = self.an.now
                self.an.update_settings(bph=s.bph, lift_angle=s.lift_angle, avg_seconds=s.avg_seconds,
                                        amp_cal_offset=s.amp_cal_offset, filter=s.filter, gain_db=s.gain_db,
                                        rate_cal=s.rate_cal)
                if self.an.now < t_before:
                    # změna BPH / filtru začala měření znovu (čas od nuly) → rozběhnuté měření polohy
                    # by mělo rozbitý čas; zruš ho a ať Hub vynuluje pásku i historii
                    self.history.clear()
                    self.capture = None
                    self._beat_sent = 0
                    self._lock_seen = None
        if restart:
            self.stop()
            self.start()

    # ── poloha ──────────────────────────────────────────────────────────────
    def start_capture(self, seconds: float, settle: float) -> None:
        with self.lock:
            if not self.running or self.an is None:
                raise RuntimeError("Nejdřív spusť poslech.")
            self.capture = {"phase": "settle", "t0": self.an.now, "seconds": float(seconds),
                            "settleSeconds": float(settle), "result": None}
            self.an.window_start_t = None

    def cancel_capture(self) -> None:
        with self.lock:
            self.capture = None
            if self.an is not None:
                self.an.window_start_t = None

    # ── nahrávání ───────────────────────────────────────────────────────────
    def start_recording(self, order_id: Optional[int], seconds: float) -> dict:
        with self.lock:
            if not self.running:
                raise RuntimeError("Nejdřív spusť poslech.")
            if self.rec:
                raise RuntimeError("Už se nahrává.")
            pre = list(self.preroll)
            self.rec = {"orderId": order_id, "max": float(min(120.0, max(5.0, seconds))),
                        "blocks": pre, "n": sum(len(b) for b in pre), "started": time.time(),
                        "file": recordings.new_name(order_id)}
            return {"file": self.rec["file"]}

    def stop_recording(self) -> dict:
        with self.lock:
            if not self.rec:
                raise RuntimeError("Nic se nenahrává.")
            return self._finish_recording()

    def _finish_recording(self) -> dict:
        rec, self.rec = self.rec, None
        x = np.concatenate(rec["blocks"]) if rec["blocks"] else np.zeros(0, dtype=np.float32)
        res = self.state.get("rate"), self.state.get("amplitude"), self.state.get("beatError")
        meta = {"orderId": rec["orderId"], "sampleRate": self.sr, "bph": self.state.get("bph"),
                "liftAngle": self.settings["liftAngle"], "settings": self.settings,
                "device": self.device["name"] if self.device else None,
                "live": {"rate": res[0], "amplitude": res[1], "beatError": res[2]}}
        threading.Thread(target=recordings.save, args=(rec["file"], x, self.sr, meta), daemon=True).start()
        return {"file": rec["file"]}

    # ── zpracování ──────────────────────────────────────────────────────────
    def _run(self) -> None:
        last_state = last_scope = last_hist = 0.0
        pending_beats: list = []
        while self.running:
            try:
                blk = self.q.get(timeout=0.25)
            except queue.Empty:
                continue
            blocks = [blk]
            while len(blocks) < 64:
                try:
                    blocks.append(self.q.get_nowait())
                except queue.Empty:
                    break
            x = np.concatenate(blocks)
            with self.lock:
                an = self.an
                if an is None:
                    continue
                self.preroll.append(x)
                self.preroll_n += len(x)
                while self.preroll and self.preroll_n - len(self.preroll[0]) >= PREROLL_S * self.sr:
                    self.preroll_n -= len(self.preroll.popleft())
                if self.rec:
                    self.rec["blocks"].append(x)
                    self.rec["n"] += len(x)
                    if self.rec["n"] >= self.rec["max"] * self.sr + PREROLL_S * self.sr:
                        self._finish_recording()
                try:
                    an.feed(x)
                except Exception as e:  # noqa: BLE001
                    log.exception("feed")
                    self.error = f"Chyba výpočtu: {e}"
                    an.reset()
                    continue
                now = time.monotonic()
                self._advance_capture()
                if now - last_state >= 0.125:
                    last_state = now
                    self.state = self._compute_state()
                    payload = self._state_payload()
                    beats = self._new_beats()
                else:
                    payload, beats = None, None
                scope = None
                if now - last_scope >= 0.5 and an.locked:
                    last_scope = now
                    try:
                        scope = an.scope()
                    except Exception:  # noqa: BLE001
                        log.exception("scope")
                hist = None
                if now - last_hist >= 1.0 and self.state.get("rate") is not None:
                    last_hist = now
                    hist = {"t": _num(an.now, 2), "rate": self.state.get("rate"),
                            "amplitude": self.state.get("amplitude"), "beatError": self.state.get("beatError")}
                    self.history.append(hist)
            if payload is not None:
                self._broadcast("state", payload)
            if beats:
                pending_beats.extend(beats)
            if pending_beats and (payload is not None):
                self._broadcast("beats", {"beats": pending_beats[-400:]})
                pending_beats = []
            if scope is not None:
                self._broadcast("scope", scope)
            if hist is not None:
                self._broadcast("history", hist)

    def _advance_capture(self) -> None:
        c, an = self.capture, self.an
        if not c or an is None or c["phase"] == "done":
            return
        el = an.now - c["t0"]
        if c["phase"] == "settle" and el >= c["settleSeconds"]:
            c["phase"] = "measure"
            c["tm"] = an.now
            an.window_start_t = an.now
        elif c["phase"] == "measure" and an.now - c["tm"] >= c["seconds"]:
            r = an.result()
            c["phase"] = "done"
            c["result"] = {"rate": _num(r.rate, 2), "beatError": _num(r.beat_error, 3),
                           "amplitude": _num(r.amplitude, 1), "beats": r.beats, "quality": r.quality}
            an.window_start_t = None

    def _compute_state(self) -> dict:
        an = self.an
        r = an.result()
        t_now = an.now
        lv = [v for t, v in an.level_hist if t >= t_now - 0.5]
        level_db = 20 * math.log10(max(max(lv) if lv else 0.0, 1e-6))
        clipping = any(c for t, c in an.clip_hist if t >= t_now - 1.0)
        if clipping:
            status, msg = "clipping", "Příliš hlasité — sniž zesílení."
        elif level_db < -70:
            status, msg = "no_signal", "Žádný zvuk — přilož hodinky ke stojánku."
        elif not an.locked:
            status, msg = "searching", "Hledám tikání…"
        else:
            status, msg = "locked", "Měřím"
        if self.error:
            status, msg = "error", self.error
        if status == "locked" and r.amp_note:
            msg = r.amp_note
        return {
            "status": status, "message": msg, "levelDb": _num(level_db, 1),
            "snrDb": _num(r.snr_db, 1) if an.locked else None,
            "bph": an.bph, "bphAuto": self.settings["bph"] == "auto",
            "liftAngle": self.settings["liftAngle"],
            "rate": _num(r.rate, 2) if an.locked else None,
            "beatError": _num(r.beat_error, 3) if an.locked else None,
            "amplitude": _num(r.amplitude, 1) if an.locked else None,
            "amplitudeTic": _num(r.amplitude_tic, 1) if an.locked else None,
            "amplitudeToc": _num(r.amplitude_toc, 1) if an.locked else None,
            "quality": r.quality if an.locked else 0, "beats": r.beats,
            "windowSeconds": _num(r.window_seconds, 2), "residualUs": _num(r.residual_us, 1),
        }

    def _state_payload(self) -> dict:
        if not self.running:
            st = {"status": "idle", "message": "Poslech je vypnutý."}
        elif not self.state:
            st = {"status": "searching", "message": "Spouštím poslech…"}
        else:
            st = dict(self.state)
        st["t"] = _num(self.an.now, 3) if self.an else 0.0
        st["listening"] = self.running
        c = self.capture
        if c:
            el = (self.an.now - c["t0"]) if self.an else 0.0
            st["capture"] = {"phase": c["phase"], "elapsed": _num(el, 2), "seconds": c["seconds"],
                             "settleSeconds": c["settleSeconds"], "result": c["result"]}
        else:
            st["capture"] = None
        return st

    def _new_beats(self) -> list:
        an = self.an
        if an.lock_id != self._lock_seen:
            self._lock_seen = an.lock_id
            self._beat_sent = -1
            self._broadcast("relock", {"lockId": an.lock_id})
        off = an._class_off
        slope, t_c = getattr(an, "_off_slope", (0.0, 0.0))
        out = []
        for b in an.beats:
            if b.k <= self._beat_sent:
                continue
            t = b.t + off.get(b.tic, 0.0) + slope * (b.t - t_c)
            out.append({"k": b.k, "t": round(t, 6), "tic": b.tic, "ok": b.ok})
        if out:
            self._beat_sent = out[-1]["k"]
        return out

    # ── SSE ─────────────────────────────────────────────────────────────────
    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=400)
        with self.lock:
            self.subs.append(q)
            self.touch()
        q.put(("state", self._state_payload()))
        for h in list(self.history)[-600:]:
            q.put(("history", h))
        return q

    def unsubscribe(self, q: queue.Queue) -> None:
        with self.lock:
            if q in self.subs:
                self.subs.remove(q)

    def _broadcast(self, ev: str, data: dict) -> None:
        for q in list(self.subs):
            try:
                q.put_nowait((ev, data))
            except queue.Full:
                pass  # pomalý klient: přeskočí

    def _watchdog(self) -> None:
        while True:
            time.sleep(5)
            if self.running and not self.subs and time.monotonic() - self.last_activity > IDLE_STOP_S \
                    and not self.rec:
                log.info("idle stop")
                self.stop()

    def status(self) -> dict:
        devs = self.devices()
        return {"version": "1.0", "listening": self.running, "device": self.device and {
            "id": self.device["id"], "name": self.device["name"], "hostApi": self.device["hostApi"]},
            "sampleRate": self.sr, "devices": devs, "settings": self.settings,
            "recording": None if not self.rec else {
                "file": self.rec["file"], "seconds": _num(self.rec["n"] / (self.sr or 1) - 0, 1),
                "maxSeconds": self.rec["max"]},
            "error": self.error}


def result_dict(r) -> dict:
    d = asdict(r)
    return {"rate": _num(d["rate"], 2), "beatError": _num(d["beat_error"], 3), "amplitude": _num(d["amplitude"], 1),
            "amplitudeTic": _num(d["amplitude_tic"], 1), "amplitudeToc": _num(d["amplitude_toc"], 1),
            "beats": d["beats"], "quality": d["quality"], "residualUs": _num(d["residual_us"], 1),
            "windowSeconds": _num(d["window_seconds"], 2), "note": d["amp_note"]}
