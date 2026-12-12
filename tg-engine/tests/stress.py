"""
Náhodná zátěžová sada: python tests/stress.py [počet] [seed] [noclk] [nodrift] [noasym]
Vypíše chybovost a nejhorší případy. Pravda = simulace (střed kmitu, skutečná amplituda).
"""
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tg_engine.dsp import Settings, analyze_signal  # noqa: E402
from tg_engine.sim import SimParams, simulate  # noqa: E402

FLAGS = set(a for a in sys.argv[1:] if not a.lstrip("-").isdigit())


def random_case(rng):
    bph = int(rng.choice([18000, 19800, 21600, 25200, 28800, 28800, 28800, 36000]))
    amp = float(rng.uniform(150, 320))
    c = dict(
        sr=int(rng.choice([44100, 48000, 96000, 96000])),
        bph=bph,
        amplitude_deg=amp,
        toc_amp_deg=amp + float(rng.uniform(-15, 15)) if rng.random() < 0.3 else None,
        rate_spd=float(rng.uniform(-60, 60)),
        beat_error_ms=float(rng.choice([0.0, rng.uniform(0, 1.0), rng.uniform(1, 3)])),
        lift_angle_deg=float(rng.choice([44, 48, 50, 52, 52, 52, 54])),
        ring_ms=float(rng.uniform(3, 12)),
        long_ring_ms=float(rng.choice([0, 0, rng.uniform(8, 40)])),
        long_ring_level=float(rng.uniform(0.2, 0.8)),
        noise_rms=float(10 ** rng.uniform(-3.3, -1.6)),
        hum_rms=float(rng.choice([0, 0, 0.01, 0.05])),
        unlock_level=float(rng.uniform(0.15, 0.6)),
        impulse_level=float(rng.uniform(0.2, 0.9)),
        toc_level=float(rng.uniform(0.6, 1.2)),
        missing_every=int(rng.choice([0, 0, 0, 23, 9])),
        extra_clicks_per_s=float(rng.choice([0, 0, 0.2, 0.5])),
        gain=float(10 ** rng.uniform(-1.5, 0.2)),
        amp_drift_deg_per_s=float(rng.choice([0, 0, -1.0, 0.5])),
        resonances_hz=tuple(float(f) for f in rng.uniform([2000, 3500, 6000, 9000], [3500, 6000, 9000, 14000])),
    )
    if "noclk" in FLAGS:
        c["extra_clicks_per_s"] = 0.0
    if "nodrift" in FLAGS:
        c["amp_drift_deg_per_s"] = 0.0
    if "noasym" in FLAGS:
        c["toc_amp_deg"] = None
    return c


def run(n, seed, seconds=16.0, verbose=True):
    rng = np.random.default_rng(seed)
    rows = []
    t_all = 0.0
    for i in range(n):
        c = random_case(rng)
        p = SimParams(seconds=seconds, seed=1000 * seed + i, **c)
        x, truth = simulate(p)
        t0 = time.perf_counter()
        an, r = analyze_signal(x, p.sr, Settings(lift_angle=p.lift_angle_deg))
        t_all += time.perf_counter() - t0
        amp_true = float(np.mean(truth.amplitude_deg))
        rows.append(dict(i=i, c=c, bph_ok=an.bph == p.bph,
                         rate_err=None if r.rate is None else r.rate - p.rate_spd,
                         be_err=None if r.beat_error is None else r.beat_error - p.beat_error_ms,
                         amp_err=None if r.amplitude is None else r.amplitude - amp_true,
                         q=r.quality, amp_true=amp_true))
    if not verbose:
        return rows

    def frac(pred):
        return sum(1 for r in rows if pred(r)) / len(rows) * 100

    print(f"cases {n}, avg analyze time {t_all / n:.2f} s per {seconds:.0f} s of audio, flags {sorted(FLAGS)}")
    print(f"BPH wrong        {frac(lambda r: not r['bph_ok']):5.1f} %")
    print(f"rate missing     {frac(lambda r: r['rate_err'] is None):5.1f} %   |err|>0.5 s/d {frac(lambda r: r['rate_err'] is not None and abs(r['rate_err']) > 0.5):5.1f} %   >2 s/d {frac(lambda r: r['rate_err'] is not None and abs(r['rate_err']) > 2):5.1f} %")
    print(f"BE |err|>0.1 ms  {frac(lambda r: r['be_err'] is not None and abs(r['be_err']) > 0.1):5.1f} %   >0.3 ms {frac(lambda r: r['be_err'] is not None and abs(r['be_err']) > 0.3):5.1f} %")
    print(f"amp missing      {frac(lambda r: r['amp_err'] is None):5.1f} %   |err|>5 deg {frac(lambda r: r['amp_err'] is not None and abs(r['amp_err']) > 5):5.1f} %   >10 deg {frac(lambda r: r['amp_err'] is not None and abs(r['amp_err']) > 10):5.1f} %")
    errs = [abs(r['amp_err']) for r in rows if r['amp_err'] is not None]
    if errs:
        print(f"amp |err| median {np.median(errs):.1f} deg, p90 {np.percentile(errs, 90):.1f} deg")

    def badness(r):
        s = 0.0 if r['bph_ok'] else 1e4
        s += 100 if r['amp_err'] is None else abs(r['amp_err'])
        s += 20 * abs(r['rate_err'] or 0) + 100 * abs(r['be_err'] or 0)
        return -s
    for r in sorted(rows, key=badness)[:10]:
        c = r['c']
        f = lambda v, d: None if v is None else round(v, d)  # noqa: E731
        print(f"  #{r['i']:>3} bph {c['bph']} ok={r['bph_ok']} amp {r['amp_true']:.0f} err {f(r['amp_err'], 1)}"
              f" rate {f(r['rate_err'], 2)} be {f(r['be_err'], 3)} q {r['q']}"
              f" | sr {c['sr']} ring {c['ring_ms']:.1f} long {c['long_ring_ms']:.0f}/{c['long_ring_level']:.1f} noise {c['noise_rms']:.4f}"
              f" unl {c['unlock_level']:.2f} imp {c['impulse_level']:.2f} miss {c['missing_every']} clk {c['extra_clicks_per_s']}"
              f" drift {c['amp_drift_deg_per_s']} asym {c['toc_amp_deg'] is not None} gain {c['gain']:.2f}")
    return rows


if __name__ == "__main__":
    nums = [int(a) for a in sys.argv[1:] if a.lstrip("-").isdigit()]
    run(nums[0] if nums else 60, nums[1] if len(nums) > 1 else 1)
