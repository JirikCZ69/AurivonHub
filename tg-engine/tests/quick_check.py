"""Rychlé porovnání měření se simulací (ruční spuštění, výpis tabulky)."""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tg_engine.dsp import Settings, analyze_signal  # noqa: E402
from tg_engine.sim import SimParams, simulate  # noqa: E402

CASES = [
    dict(bph=28800, amplitude_deg=280, rate_spd=5, beat_error_ms=0.3),
    dict(bph=28800, amplitude_deg=200, rate_spd=-12, beat_error_ms=1.2),
    dict(bph=21600, amplitude_deg=250, rate_spd=2, beat_error_ms=0.5),
    dict(bph=18000, amplitude_deg=230, rate_spd=-30, beat_error_ms=0.0),
    dict(bph=36000, amplitude_deg=300, rate_spd=1, beat_error_ms=0.2),
    dict(bph=28800, amplitude_deg=270, rate_spd=3, beat_error_ms=0.4, long_ring_ms=12, long_ring_level=0.6, ring_ms=9),
    dict(bph=28800, amplitude_deg=160, rate_spd=8, beat_error_ms=2.0, noise_rms=0.01),
    dict(bph=21600, amplitude_deg=310, rate_spd=0, beat_error_ms=0.1, noise_rms=0.02, extra_clicks_per_s=0.3),
    dict(bph=18000, amplitude_deg=280, rate_spd=15, beat_error_ms=0.6, sr=48000),
    dict(bph=28800, amplitude_deg=260, rate_spd=-4, beat_error_ms=0.3, sr=44100, missing_every=17),
]

if __name__ == "__main__":
    print(f"{'case':<5}{'bph':>6} {'rate':>14} {'BE ms':>12} {'amp':>16} {'tic/toc':>14} {'q':>4} {'s':>5}")
    for i, c in enumerate(CASES):
        p = SimParams(seconds=20, seed=i + 3, **c)
        x, truth = simulate(p)
        t0 = time.perf_counter()
        an, r = analyze_signal(x, p.sr, Settings(lift_angle=p.lift_angle_deg))
        dt = time.perf_counter() - t0
        f = lambda v, d=1: "—" if v is None else f"{v:.{d}f}"
        print(f"{i:<5}{str(an.bph):>6} {f(r.rate,2):>6}/{c.get('rate_spd',0):>6.1f}  {f(r.beat_error,2):>5}/{c.get('beat_error_ms',0):>4.1f}"
              f"  {f(r.amplitude):>6}/{c['amplitude_deg']:>6.0f}  {f(r.amplitude_tic,0):>5}/{f(r.amplitude_toc,0):>5} {r.quality:>4} {dt:5.2f}")
