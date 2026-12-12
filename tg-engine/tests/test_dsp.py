"""Přesnost měření na simulovaných hodinkách se známými hodnotami (python -m pytest tg-engine/tests)."""
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tg_engine import dsp  # noqa: E402
from tg_engine.sim import SimParams, simulate  # noqa: E402


def measure(**kw):
    p = SimParams(seconds=kw.pop("seconds", 16), seed=kw.pop("seed", 7), **kw)
    x, truth = simulate(p)
    an, r = dsp.analyze_signal(x, p.sr, dsp.Settings(lift_angle=p.lift_angle_deg))
    return p, an, r


@pytest.mark.parametrize("bph,amp,rate,be", [
    (28800, 280, 5.0, 0.3),
    (28800, 200, -12.0, 1.2),
    (21600, 250, 2.0, 0.5),
    (18000, 230, -30.0, 0.0),
    (36000, 300, 1.0, 0.2),
    (19800, 310, 0.0, 0.1),
    (28800, 160, 8.0, 2.0),
])
def test_accuracy_clean(bph, amp, rate, be):
    p, an, r = measure(bph=bph, amplitude_deg=amp, rate_spd=rate, beat_error_ms=be)
    assert an.bph == bph
    assert abs(r.rate - rate) < 0.3
    assert abs(r.beat_error - be) < 0.05
    assert r.amplitude is not None and abs(r.amplitude - amp) < 3.0
    assert r.quality >= 80


def test_heavy_ringing_stand():
    """Silně doznívající stojánek (jako piezo AurivonTG) — zvuky se slévají."""
    p, an, r = measure(bph=28800, amplitude_deg=270, rate_spd=3, beat_error_ms=0.4,
                       ring_ms=11, long_ring_ms=25, long_ring_level=0.7)
    assert abs(r.rate - 3) < 0.3
    assert abs(r.beat_error - 0.4) < 0.08
    assert r.amplitude is not None and abs(r.amplitude - 270) < 5


@pytest.mark.parametrize("sr", [44100, 48000, 96000])
def test_sample_rates(sr):
    p, an, r = measure(sr=sr, bph=28800, amplitude_deg=260, rate_spd=-4, beat_error_ms=0.3)
    assert abs(r.rate + 4) < 0.3 and abs(r.amplitude - 260) < 4


def test_noise_and_missing_beats():
    p, an, r = measure(bph=21600, amplitude_deg=250, rate_spd=6, beat_error_ms=0.6,
                       noise_rms=0.015, missing_every=9)
    assert abs(r.rate - 6) < 0.5
    assert abs(r.beat_error - 0.6) < 0.1
    assert r.amplitude is None or abs(r.amplitude - 250) < 8


def test_stray_clicks_do_not_break_measurement():
    p, an, r = measure(bph=28800, amplitude_deg=275, rate_spd=2, beat_error_ms=0.5,
                       extra_clicks_per_s=0.5)
    assert abs(r.rate - 2) < 0.5
    assert abs(r.beat_error - 0.5) < 0.1
    assert r.amplitude is None or abs(r.amplitude - 275) < 8


def test_forced_bph_and_lift_angle():
    p = SimParams(seconds=12, seed=3, bph=18000, amplitude_deg=240, lift_angle_deg=44)
    x, _ = simulate(p)
    an, r = dsp.analyze_signal(x, p.sr, dsp.Settings(bph=18000, lift_angle=44))
    assert an.bph == 18000 and abs(r.amplitude - 240) < 4
    # špatný zdvihový úhel mění jen amplitudu, ne chod (jako u každého timegrapheru)
    an2, r2 = dsp.analyze_signal(x, p.sr, dsp.Settings(bph=18000, lift_angle=52))
    assert abs(r2.rate - r.rate) < 0.05 and r2.amplitude > r.amplitude + 20


def test_silence_gives_no_numbers():
    sr = 48000
    x = (np.random.default_rng(1).standard_normal(sr * 8) * 0.001).astype(np.float32)
    an, r = dsp.analyze_signal(x, sr)
    assert r.rate is None and r.amplitude is None


def test_amplitude_formula_roundtrip():
    T = 3600 / 28800
    for A in (150, 220, 300, 350):
        t = dsp.lift_time(A, 52, T)
        assert math.isclose(dsp.amplitude_from_lift(t, 52, T), A, rel_tol=1e-9)
    # 28800, LA 52°, 300° → 6,906 ms (kontrola proti literatuře)
    assert abs(dsp.lift_time(300, 52, T) * 1000 - 6.906) < 0.002


def test_live_window_and_capture_mode():
    p = SimParams(seconds=24, seed=11, bph=28800, amplitude_deg=265, rate_spd=-7, beat_error_ms=0.4)
    x, _ = simulate(p)
    an = dsp.Analyzer(p.sr, dsp.Settings(avg_seconds=8))
    step = p.sr // 50
    for i in range(0, len(x), step):
        an.feed(x[i:i + step])
        if an.now > 12 and an.window_start_t is None:
            an.window_start_t = an.now
    r = an.result()
    assert 10.0 <= r.window_seconds <= 12.5
    assert abs(r.rate + 7) < 0.3 and abs(r.amplitude - 265) < 4


def test_scope_payload():
    p, an, r = measure(seconds=10)
    s = an.scope()
    assert s and s["tic"] and s["toc"] and len(s["tic"]) == len(s["toc"])
    assert s["ticMarks"]["unlockMs"] < 0 < s["ticMarks"]["dropMs"]
    lift = s["ticMarks"]["dropMs"] - s["ticMarks"]["unlockMs"]
    assert abs(lift - s["liftMs"]["tic"]) < 0.01


def test_random_stress_bounds():
    """Náhodné hodinky + rušení: žádný úlet (chyby jen jako „—", ne vymyšlená čísla)."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stress  # noqa: PLC0415
    rows = stress.run(24, 5, seconds=16, verbose=False)
    for r in rows:
        assert r["bph_ok"]
        c = r["c"]
        calm = c["amp_drift_deg_per_s"] == 0 and c["toc_amp_deg"] is None and c["extra_clicks_per_s"] == 0
        if calm:
            assert abs(r["rate_err"]) < 1.0
    amp_errs = [abs(r["amp_err"]) for r in rows if r["amp_err"] is not None]
    assert np.median(amp_errs) < 2.0


# ─────────────────────────────────────────────────────────────────────────────
#  Okrajové případy (revize DSP 2026-12-12)
# ─────────────────────────────────────────────────────────────────────────────

def stream(x, sr, an, hook=None, every=None):
    """Živé měření: bloky po 20 ms jako ze zvukovky. Vrací [(čas, výsledek)] každých `every` s."""
    step = sr // 50
    out, nxt = [], every
    for i in range(0, len(x), step):
        an.feed(x[i:i + step])
        if hook:
            hook(an)
        if every and an.now >= nxt:
            nxt += every
            out.append((an.now, an.result()))
    return out


@pytest.mark.parametrize("bph", [12000, 14400, 17280, 43200])
def test_rare_bph(bph):
    """17280 se dřív pletlo s 18000 (chod −3452 s/den při kvalitě 100)."""
    p, an, r = measure(bph=bph, amplitude_deg=260, rate_spd=4, beat_error_ms=0.4)
    assert an.bph == bph
    assert abs(r.rate - 4) < 0.3 and abs(r.beat_error - 0.4) < 0.05
    assert r.amplitude is not None and abs(r.amplitude - 260) < 3


@pytest.mark.parametrize("bph,amp", [(28800, 120), (21600, 135), (28800, 150), (28800, 330), (21600, 345), (28800, 360)])
def test_amplitude_extremes(bph, amp):
    p, an, r = measure(bph=bph, amplitude_deg=amp, rate_spd=-3, beat_error_ms=0.3)
    assert abs(r.rate + 3) < 0.3
    assert r.amplitude is not None and abs(r.amplitude - amp) < 3


@pytest.mark.parametrize("bph,be", [(28800, 3.0), (28800, 8.0), (18000, 5.0), (36000, 8.0)])
def test_large_beat_error(bph, be):
    p, an, r = measure(bph=bph, amplitude_deg=270, rate_spd=2, beat_error_ms=be)
    assert an.bph == bph
    assert abs(r.rate - 2) < 0.3 and abs(r.beat_error - be) < 0.05
    assert r.amplitude is not None and abs(r.amplitude - 270) < 3


@pytest.mark.parametrize("la", [40, 60])
def test_lift_angle_range(la):
    p, an, r = measure(lift_angle_deg=la, amplitude_deg=250, rate_spd=1)
    assert r.amplitude is not None and abs(r.amplitude - 250) < 3


def test_sample_rate_192k():
    p, an, r = measure(sr=192000, bph=28800, amplitude_deg=260, rate_spd=-4, beat_error_ms=0.3, seconds=10)
    assert abs(r.rate + 4) < 0.3 and abs(r.amplitude - 260) < 4


def test_hum_and_dc_offset():
    p, an, r = measure(amplitude_deg=260, rate_spd=3, hum_rms=0.2, dc_offset=0.3)
    assert abs(r.rate - 3) < 0.3 and abs(r.amplitude - 260) < 3


def test_clipping_hides_amplitude_not_rate():
    """Tvrdě přebuzený vstup: chod dál platí, amplituda „—" (dřív o 12° vedle bez varování)."""
    p, an, r = measure(amplitude_deg=260, rate_spd=3, beat_error_ms=0.5, gain=8.0, clip_level=1.0)
    assert abs(r.rate - 3) < 0.3 and abs(r.beat_error - 0.5) < 0.05
    assert r.amplitude is None and r.amp_note and "přebuzený" in r.amp_note
    # mírné přebuzení části úderů: přebuzené se z tvaru vyřadí, amplituda zůstane správná
    p, an, r = measure(amplitude_deg=260, rate_spd=3, beat_error_ms=0.5, gain=3.0, clip_level=1.0)
    assert any(b.clip for b in an.beats)
    assert r.amplitude is not None and abs(r.amplitude - 260) < 3


@pytest.mark.parametrize("true_bph,forced", [(28800, 14400), (36000, 18000), (36000, 12000), (43200, 21600),
                                             (14400, 28800), (17280, 18000)])
def test_wrong_forced_bph_reports_nothing(true_bph, forced):
    p = SimParams(seconds=12, seed=3, bph=true_bph, amplitude_deg=260, rate_spd=3)
    x, _ = simulate(p)
    an, r = dsp.analyze_signal(x, p.sr, dsp.Settings(bph=forced))
    assert r.rate is None and r.amplitude is None


@pytest.mark.parametrize("bph", [12000, 17280, 28800, 43200])
def test_correct_forced_bph_locks(bph):
    p = SimParams(seconds=12, seed=3, bph=bph, amplitude_deg=260, rate_spd=3, beat_error_ms=0.4)
    x, _ = simulate(p)
    an, r = dsp.analyze_signal(x, p.sr, dsp.Settings(bph=bph))
    assert an.bph == bph and abs(r.rate - 3) < 0.3 and abs(r.amplitude - 260) < 3


def test_long_session_ring_wrap_and_memory():
    """210 s živě po 20 ms: kruhové buffery se mnohokrát přetočí, deque úderů je plná — bez driftu."""
    p = SimParams(sr=48000, seconds=210, seed=3, bph=28800, amplitude_deg=270, rate_spd=6, beat_error_ms=0.4)
    x, _ = simulate(p)
    an = dsp.Analyzer(p.sr, dsp.Settings(avg_seconds=8))
    rows = stream(x, p.sr, an, every=20.0)
    assert an.lock_id == 1 and an.locked
    assert len(an.beats) == dsp.Analyzer.MAX_STORED
    for t, r in rows[1:]:
        assert abs(r.rate - 6) < 0.3 and abs(r.beat_error - 0.4) < 0.05 and abs(r.amplitude - 270) < 3


def test_ring_large_block():
    """Blok delší než buffer (zpožděné zpracování) nesmí rozhodit absolutní indexy."""
    rg = dsp.Ring(10)
    rg.push(np.arange(3, dtype=np.float32))
    rg.push(np.arange(3, 27, dtype=np.float32))      # konec 27 není násobek velikosti
    assert rg.end == 27 and rg.start == 17
    assert np.array_equal(rg.get(17, 27), np.arange(17, 27))
    assert np.array_equal(rg.get(22, 25), np.arange(22, 25))
    rg.push(np.arange(27, 31, dtype=np.float32))
    assert np.array_equal(rg.get(21, 31), np.arange(21, 31))
    assert rg.get(20, 30) is None and rg.get(30, 32) is None


def test_relock_after_watch_removed():
    """3 s ticho uprostřed (hodinky sundané), pak jiná fáze: znovu zámek, žádné falešné zámky na šumu."""
    p = SimParams(seconds=30, seed=4, bph=28800, amplitude_deg=260, rate_spd=-5, beat_error_ms=0.6)
    x, _ = simulate(p)
    x = x.copy()
    sr = p.sr
    g0, g1 = 12 * sr, 15 * sr
    x[g0:g1] = np.random.default_rng(0).standard_normal(g1 - g0) * 0.002
    x2, _ = simulate(SimParams(seconds=15, seed=9, bph=28800, amplitude_deg=260, rate_spd=-5, beat_error_ms=0.6))
    x[g1:] = x2[: len(x) - g1]
    an = dsp.Analyzer(sr, dsp.Settings(avg_seconds=8))
    rows = stream(x, sr, an, every=1.0)
    assert an.locked and an.lock_id <= 4          # ztráta + jeden nový zámek (dřív i falešné na šumu)
    r = rows[-1][1]
    assert abs(r.rate + 5) < 0.3 and abs(r.beat_error - 0.6) < 0.05 and abs(r.amplitude - 260) < 3


def test_settings_change_mid_run():
    p = SimParams(seconds=24, seed=5, bph=28800, amplitude_deg=260, rate_spd=2)
    x, _ = simulate(p)
    an = dsp.Analyzer(p.sr, dsp.Settings(avg_seconds=8, lift_angle=52))
    done = set()

    def hook(an):
        if an.now > 10 and "la" not in done:
            done.add("la")
            an.update_settings(lift_angle=44)
        if an.now > 14 and "bph" not in done:
            done.add("bph")
            an.update_settings(bph=28800)      # nový zámek, ale časová osa a zvuk zůstávají
    rows = stream(x, p.sr, an, hook=hook, every=1.0)
    r12 = [r for t, r in rows if 12.5 < t < 13.5][0]
    assert abs(r12.amplitude - 220) < 3           # 44/52 přepočet ihned (A = LA/(2 sin x))
    assert abs(an.now - 24) < 0.05                # BPH změna nevynulovala čas (dřív reset → now = 0)
    assert an.locked and an.bph == 28800
    assert abs(rows[-1][1].rate - 2) < 0.3


def test_quality_meaningful():
    _, _, clean = measure(amplitude_deg=270, rate_spd=2, beat_error_ms=0.3)
    _, _, noisy = measure(amplitude_deg=270, rate_spd=2, beat_error_ms=0.3, noise_rms=0.03, jitter_us=150,
                          missing_every=7, ring_ms=11, long_ring_ms=25, long_ring_level=0.7)
    assert 0 <= noisy.quality <= 100 and 0 <= clean.quality <= 100
    assert clean.quality >= 90 and noisy.quality <= 60
    assert noisy.rate_sd is not None and clean.rate_sd < noisy.rate_sd
