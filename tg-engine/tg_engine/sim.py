"""
Syntetický zvuk krokového mechanismu se ZNÁMÝMI hodnotami (chod, amplituda, chyba úderu).

Slouží k ověření měření bez stojánku: test vygeneruje signál, změří ho a porovná s pravdou.

Fyzika (stejná, ze které vychází vzorec amplitudy):
  Setrvačka kmitá θ(t) = A·sin(ω·t), ω = π·BPH_skut/3600 (dva údery na jeden kmit).
  Úder nastane při průchodu středem. Během zdvihového úhlu LA (θ od −LA/2 do +LA/2) se ozvou zvuky:
    1. odjištění (unlock)  … θ = −LA/2
    2. impuls              … θ ≈ −LA/2 + 0,30·LA (delší, šumový)
    3. dopad (drop)        … θ = +LA/2
  Čas mezi 1. a 3. zvukem t = 2·asin(LA/(2A))/ω  ⇔  A = LA / (2·sin(ω·t/2)).
Chyba úderu (BE): liché údery jsou posunuté o +BE → intervaly se střídají T+BE a T−BE.

Snímač (piezo + zesilovač) je model z několika tlumených rezonancí; volitelně silné doznívání
(desítky ms), které zvuky slévá dohromady — přesně to, co trápí měření amplitudy v AurivonTG.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class SimParams:
    sr: int = 96000
    bph: int = 28800
    rate_spd: float = 0.0          # s/den (+ = předchází)
    beat_error_ms: float = 0.0
    amplitude_deg: float = 270.0
    lift_angle_deg: float = 52.0
    seconds: float = 20.0
    noise_rms: float = 0.002       # bílý šum vůči špičce ~1
    hum_rms: float = 0.0           # síťový brum 50 Hz (+ harmonické)
    jitter_us: float = 4.0         # náhodný rozptyl času každého zvuku
    amp_jitter: float = 0.12       # relativní rozptyl hlasitosti zvuků
    ring_ms: float = 6.0           # doba doznívání hlavních rezonancí (τ)
    long_ring_ms: float = 0.0      # dlouhé doznívání stojánku (τ), 0 = bez
    long_ring_level: float = 0.25
    unlock_level: float = 0.35
    impulse_level: float = 0.55
    drop_level: float = 1.0
    toc_level: float = 0.85        # liché údery bývají jinak hlasité
    toc_amp_deg: float | None = None   # jiná amplituda pro liché údery (asymetrie), None = stejná
    resonances_hz: tuple = (3100.0, 4700.0, 7300.0, 11800.0)
    missing_every: int = 0         # každý n-tý úder vynechat (0 = nikdy)
    gain: float = 1.0
    seed: int = 1
    extra_clicks_per_s: float = 0.0   # náhodné rušivé klepnutí (ruka, stůl)
    amp_drift_deg_per_s: float = 0.0  # pomalá změna amplitudy (natahování / dobíhání)
    dc_offset: float = 0.0            # stejnosměrná složka vstupu (posunutá nula zvukovky)
    clip_level: float = 0.0           # tvrdé oříznutí na ±clip_level po zesílení (přebuzení), 0 = bez


@dataclass
class SimTruth:
    beat_times: np.ndarray            # čas průchodu středem pro každý úder [s]
    unlock_times: np.ndarray
    drop_times: np.ndarray
    amplitude_deg: np.ndarray         # skutečná amplituda u každého úderu
    period_s: float                   # skutečný interval úderu
    params: SimParams = field(repr=False, default=None)


def _response(sr: int, p: SimParams, rng: np.random.Generator) -> np.ndarray:
    """Impulsní odezva snímače (stojánek + piezo + zesilovač): JEDNA pro celé měření, jako ve skutečnosti."""
    n = int(sr * max(5 * p.ring_ms, 5 * p.long_ring_ms, 8.0) / 1000.0)
    t = np.arange(n) / sr
    out = np.zeros(n)
    for i, f in enumerate(p.resonances_hz):
        if f >= sr / 2 * 0.95:
            continue
        tau = p.ring_ms / 1000.0 * (1.0 - 0.15 * i)
        w = (1.0, 0.8, 0.55, 0.35)[i % 4]
        out += w * np.exp(-t / tau) * np.sin(2 * np.pi * f * t + rng.uniform(-0.4, 0.4))
    if p.long_ring_ms > 0:
        out += p.long_ring_level * np.exp(-t / (p.long_ring_ms / 1000.0)) * np.sin(2 * np.pi * 2300.0 * t)
    return out


def _kernel(sr: int, h: np.ndarray, rng: np.random.Generator, dur_ms: float, noisy: bool) -> np.ndarray:
    """Jeden zvuk = budicí ráz (krátký klik nebo delší šoupavý impuls) prošlý odezvou snímače."""
    m = max(2, int(sr * dur_ms / 1000.0))
    if noisy:
        exc = rng.standard_normal(m) * np.hanning(m + 2)[1:-1]
    else:
        exc = np.hanning(m + 2)[1:-1] * (1.0 + 0.15 * rng.standard_normal(m))
    out = np.convolve(exc, h)[:len(h)]
    return out / (np.max(np.abs(out)) + 1e-12)


def simulate(p: SimParams) -> tuple[np.ndarray, SimTruth]:
    rng = np.random.default_rng(p.seed)
    sr = p.sr
    n_total = int(p.seconds * sr)
    x = np.zeros(n_total + sr)  # rezerva na doznívání

    period = (3600.0 / p.bph) / (1.0 + p.rate_spd / 86400.0)
    omega = np.pi / period            # θ(t) = A sin(ω t), půlkmit = jeden úder
    be = p.beat_error_ms / 1000.0

    beats, unlocks, drops, amps = [], [], [], []
    t0 = 0.05 + rng.uniform(0, period)
    k = 0
    h = _response(sr, p, rng)
    kernels = {
        'u': [_kernel(sr, h, rng, 0.06, False) for _ in range(6)],
        'i': [_kernel(sr, h, rng, 1.2, True) for _ in range(6)],
        'd': [_kernel(sr, h, rng, 0.08, False) for _ in range(6)],
    }

    def add(t: float, level: float, kind: str) -> None:
        kern = kernels[kind][rng.integers(0, 6)]
        pos = t * sr
        i0 = int(np.floor(pos))
        frac = pos - i0
        if i0 < 0 or i0 + len(kern) + 2 >= len(x):
            return
        # zlomkové zpoždění lineární interpolací (časování pod vzorek)
        seg = (1 - frac) * kern
        x[i0:i0 + len(kern)] += level * seg
        x[i0 + 1:i0 + 1 + len(kern)] += level * frac * kern

    while True:
        tc = t0 + k * period + (be if k % 2 else 0.0)
        if tc > p.seconds - 0.05:
            break
        a = p.amplitude_deg + p.amp_drift_deg_per_s * tc
        if k % 2 and p.toc_amp_deg is not None:
            a = p.toc_amp_deg + p.amp_drift_deg_per_s * tc
        half = p.lift_angle_deg / 2.0
        ratio = np.clip(half / a, -0.999, 0.999)
        t_u = tc - np.arcsin(ratio) / omega
        t_i = tc + np.arcsin(np.clip((-half + 0.30 * p.lift_angle_deg) / a, -0.999, 0.999)) / omega
        t_d = tc + np.arcsin(ratio) / omega
        skip = p.missing_every and k > 0 and k % p.missing_every == 0
        if not skip:
            lvl = p.toc_level if k % 2 else 1.0
            jit = p.jitter_us / 1e6
            add(t_u + rng.normal(0, jit), lvl * p.unlock_level * (1 + rng.normal(0, p.amp_jitter)), 'u')
            add(t_i + rng.normal(0, jit), lvl * p.impulse_level * (1 + rng.normal(0, p.amp_jitter)), 'i')
            add(t_d + rng.normal(0, jit), lvl * p.drop_level * (1 + rng.normal(0, p.amp_jitter)), 'd')
        beats.append(tc); unlocks.append(t_u); drops.append(t_d); amps.append(a)
        k += 1

    if p.extra_clicks_per_s > 0:
        for _ in range(rng.poisson(p.extra_clicks_per_s * p.seconds)):
            add(rng.uniform(0, p.seconds), rng.uniform(0.3, 2.0), 'd')

    x = x[:n_total]
    peak = np.max(np.abs(x)) or 1.0
    x = x / peak * 0.5
    tt = np.arange(n_total) / sr
    if p.hum_rms > 0:
        x += p.hum_rms * np.sqrt(2) * (np.sin(2 * np.pi * 50 * tt) + 0.4 * np.sin(2 * np.pi * 150 * tt + 1.0))
    x += rng.standard_normal(n_total) * p.noise_rms
    x *= p.gain
    x += p.dc_offset
    if p.clip_level > 0:
        x = np.clip(x, -p.clip_level, p.clip_level)
    truth = SimTruth(np.array(beats), np.array(unlocks), np.array(drops), np.array(amps), period, p)
    return x.astype(np.float32), truth
