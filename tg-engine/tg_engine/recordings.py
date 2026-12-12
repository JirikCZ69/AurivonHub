"""Nahrávky tikání: WAV (float32 mono) + JSON vedle, v C:\\Aurivon\\Timegrapher\\nahravky."""
from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

import numpy as np
from scipy.io import wavfile

log = logging.getLogger("tg_engine")
DIR = Path(r"C:\Aurivon\Timegrapher\nahravky")
NAME_RE = re.compile(r"^[0-9A-Za-z_-][0-9A-Za-z_.-]*\.wav$")


def new_name(order_id: Optional[int]) -> str:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"{stamp}_{'z' + str(int(order_id)) if order_id else 'bez'}.wav"


def path_of(name: str) -> Path:
    if not NAME_RE.match(name) or ".." in name:
        raise ValueError("Neplatný název souboru.")
    p = (DIR / name).resolve()
    if p.parent != DIR.resolve():
        raise ValueError("Neplatný název souboru.")
    return p


def save(name: str, x: np.ndarray, sr: int, meta: dict) -> None:
    try:
        DIR.mkdir(parents=True, exist_ok=True)
        p = path_of(name)
        wavfile.write(p, int(sr), np.asarray(x, dtype=np.float32))
        meta = dict(meta)
        meta["createdAt"] = datetime.now().isoformat(timespec="seconds")
        meta["seconds"] = round(len(x) / sr, 2)
        result = None
        try:
            from .dsp import analyze_signal  # noqa: PLC0415
            from .engine import result_dict, to_dsp  # noqa: PLC0415
            an, r = analyze_signal(np.asarray(x, dtype=np.float64), int(sr), to_dsp(meta["settings"]))
            result = result_dict(r)
            meta["bph"] = an.bph
        except Exception as e:  # noqa: BLE001
            log.warning("analyze on save: %s", e)
        meta["result"] = result
        p.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        log.info("saved %s (%.1f s)", name, len(x) / sr)
    except Exception:  # noqa: BLE001
        log.exception("save recording")


def listing() -> list:
    out = []
    if not DIR.exists():
        return out
    for p in sorted(DIR.glob("*.wav"), reverse=True):
        meta = {}
        try:
            meta = json.loads(p.with_suffix(".json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        sr = meta.get("sampleRate")
        secs = meta.get("seconds")
        if sr is None or secs is None:
            try:
                sr_, data = wavfile.read(p, mmap=True)
                sr, secs = sr_, round(len(data) / sr_, 2)
            except Exception:  # noqa: BLE001
                pass
        out.append({"file": p.name, "orderId": meta.get("orderId"),
                    "createdAt": meta.get("createdAt") or time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(p.stat().st_mtime)),
                    "seconds": secs, "sampleRate": sr, "bph": meta.get("bph"), "result": meta.get("result")})
    return out


def analyze(name: str, lift_angle: Optional[float], bph, base_settings: dict) -> dict:
    from .dsp import analyze_signal  # noqa: PLC0415
    from .engine import result_dict, to_dsp  # noqa: PLC0415
    p = path_of(name)
    sr, x = wavfile.read(p)
    x = np.asarray(x, dtype=np.float64)
    if x.ndim > 1:
        x = x.mean(axis=1)
    if np.issubdtype(np.asarray(x).dtype, np.integer):
        x = x / 32768.0
    s = dict(base_settings)
    if lift_angle is not None:
        s["liftAngle"] = float(lift_angle)
    if bph is not None:
        s["bph"] = bph
    an, r = analyze_signal(x, int(sr), to_dsp(s))
    out = result_dict(r)
    out["bph"] = an.bph
    return {"result": out, "scope": an.scope()}


def delete(name: str) -> None:
    p = path_of(name)
    p.unlink(missing_ok=True)
    p.with_suffix(".json").unlink(missing_ok=True)
