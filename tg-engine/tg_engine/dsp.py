"""
Aurivon TG Engine — měření chodu, amplitudy a chyby úderu ze zvuku krokového mechanismu.

Postup (inspirovaný Watch-O-Scope a open-source „tg" od M. Mamina, upravený pro silně
doznívající piezo stojánek AurivonTG):

 1. Pásmová propust (výchozí 1,5–15 kHz) → obálka |x| + dolní propust 3 kHz.
    Vše je kauzální a stavové; konstantní zpoždění filtrů se v rozdílech časů ruší.
 2. BPH: autokorelace obálky za posledních ~5 s; vybere se nejvyšší standardní BPH,
    které má silnou periodicitu na své délce úderu (jinak 28800 vs. 14400 nejde odlišit).
 3. Sledování úderů: předpověď dalšího úderu z odhadnuté periody, hrubé hledání korelací
    se šablonou na podvzorkované obálce, jemné dohledání v plné frekvenci + parabolická
    interpolace (přesnost v µs). Šablona zvlášť pro tik a tak, průběžně se zpřesňuje.
 4. Chod a chyba úderu: přímka t_k = a + T·k + c·[k liché] metodou nejmenších čtverců přes
    okno průměrování (jako Watch-O-Scope), s vyřazením odlehlých úderů. Chod = 86400·(T_nom/T − 1),
    chyba úderu = |c|.
 5. Amplituda: z PRŮMĚRNÉHO tvaru tiku (a zvlášť toku) za okno se najdou nástupy zvuků —
    odjištění (1. zvuk) a dopad (3. zvuk, nejsilnější nástup v rozsahu, který odpovídá
    amplitudě 110–400°). Zdvihový čas t → A = LA / (2·sin(π·t/P)), P = 2 údery (přesný vzorec,
    ne lineární přiblížení). Nástup = „pata" skoku obálky (stejná definice pro oba zvuky,
    takže doznívání předchozího zvuku výsledek neposouvá).
 6. Referenční čas úderu = střed zdvihu ((odjištění + dopad)/2) — fyzikálně průchod
    setrvačky středem; chyba úderu tak nezávisí na tom, jak hlasitý je který zvuk.
"""
from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass, field
from typing import Optional

import numpy as np
from scipy import signal as sps
from scipy.linalg import solve_toeplitz

LPC_ORDER = 32
LPC_REG = 0.01                       # „bílý šum" přidaný do odhadu: nezesiluje šum mikrofonu
STANDARD_BPH = (12000, 14400, 17280, 18000, 19800, 21600, 25200, 28800, 36000, 43200)
FILTERS = {"standard": (1500.0, 15000.0), "narrow": (3000.0, 10000.0), "wide": (400.0, 20000.0)}
AVG_CHOICES = (2, 4, 8, 16, 30, 60)

AMP_MIN, AMP_MAX = 110.0, 400.0        # rozsah, ve kterém se hledá dopad (a který se smí ukázat)
TIC_TOC_MAX_DIFF = 30.0                # větší rozdíl amplitudy tik/tak = špatně nalezené zvuky
CLIP_LEVEL = 0.985                     # |vstup| od této hodnoty = přebuzení (oříznutá špička)
CLIP_MAX_FRACTION = 0.8                # přebuzené údery se z tvaru vyřadí; když jich je víc, amplituda „—"
MAX_RATE_DEV = 0.012                   # |T/T_nom − 1| nad ≈ 1000 s/den = špatné BPH, ne chod


def lift_time(amplitude: float, lift_angle: float, period_beat: float) -> float:
    """Zdvihový čas [s] pro amplitudu A (°): t = (P/π)·asin(LA/(2A)), P = 2·T_úderu."""
    r = min(0.999999, lift_angle / (2.0 * amplitude))
    return 2.0 * period_beat / math.pi * math.asin(r)


def amplitude_from_lift(t_lift: float, lift_angle: float, period_beat: float) -> Optional[float]:
    """A = LA / (2·sin(π·t/P)), P = 2·T_úderu (přesný sinusový vzorec)."""
    if t_lift <= 0:
        return None
    x = math.pi * t_lift / (2.0 * period_beat)
    if x >= math.pi / 2:
        return None
    return lift_angle / (2.0 * math.sin(x))


# ─────────────────────────────────────────────────────────────────────────────
#  Pomocné struktury
# ─────────────────────────────────────────────────────────────────────────────

class Ring:
    """Kruhový buffer s absolutním indexováním vzorků (index 0 = první vzorek relace)."""

    def __init__(self, size: int):
        self.size = int(size)
        self.buf = np.zeros(self.size, dtype=np.float32)
        self.end = 0  # absolutní index za posledním vzorkem

    def push(self, x: np.ndarray) -> None:
        n = len(x)
        if n >= self.size:
            # vzorek s absolutním indexem p musí ležet na buf[p % size] — i po velkém bloku
            self.end += n
            self.buf[:] = np.roll(np.asarray(x[-self.size:], dtype=np.float32), self.end % self.size)
            return
        i = self.end % self.size
        first = min(n, self.size - i)
        self.buf[i:i + first] = x[:first]
        if first < n:
            self.buf[:n - first] = x[first:]
        self.end += n

    @property
    def start(self) -> int:
        return max(0, self.end - self.size)

    def get(self, a: int, b: int) -> Optional[np.ndarray]:
        """Vzorky [a, b) v absolutních indexech, nebo None, když už / ještě nejsou k dispozici."""
        if a < self.start or b > self.end or b <= a:
            return None
        i, j = a % self.size, b % self.size
        if i < j or (b - a) == 0:
            return self.buf[i:j].copy() if i < j else self.buf[i:i].copy()
        return np.concatenate((self.buf[i:], self.buf[:j]))


@dataclass
class Beat:
    k: int                 # pořadí úderu od zámku (vynechané údery posouvají k)
    t: float               # čas zarovnání [s] (počátek šablony třídy)
    tic: bool
    corr: float            # shoda tvaru se šablonou (Pearson)
    peak: float            # špička obálky (lineárně)
    snip: np.ndarray = field(repr=False, default=None)  # obálka úderu pro průměrování (snížená frekvence)
    rsnip: np.ndarray = field(repr=False, default=None)  # totéž z odrušené obálky
    ok: bool = True
    clip: bool = False     # vstup byl v okně úderu přebuzený (tvar a amplituda nejsou věrohodné)


@dataclass
class Events:
    unlock: Optional[float] = None     # [s] relativně k počátku šablony
    impulse: Optional[float] = None
    drop: Optional[float] = None
    all: list = field(default_factory=list)
    cand: list = field(default_factory=list)     # (čas, výška nad šumem dB, skok dB)
    noise_db: Optional[float] = None
    peak_db: Optional[float] = None


@dataclass
class Result:
    rate: Optional[float] = None
    beat_error: Optional[float] = None
    amplitude: Optional[float] = None
    amplitude_tic: Optional[float] = None
    amplitude_toc: Optional[float] = None
    lift_ms_tic: Optional[float] = None
    lift_ms_toc: Optional[float] = None
    beats: int = 0
    window_seconds: float = 0.0
    residual_us: Optional[float] = None
    quality: int = 0
    snr_db: Optional[float] = None
    period: Optional[float] = None
    amp_note: Optional[str] = None
    rate_sd: Optional[float] = None      # směrodatná chyba chodu z přímky [s/den] (pro kvalitu)


# ─────────────────────────────────────────────────────────────────────────────
#  Detekce zvuků v průměrném tvaru tiku
# ─────────────────────────────────────────────────────────────────────────────

def find_events(env: np.ndarray, fs: float, origin: int, period_beat: float, lift_angle: float,
                noise_region: tuple[int, int]) -> Events:
    """
    Najde odjištění / impuls / dopad v průměrné obálce jednoho typu úderu.

    env    … průměrná obálka (lineární, ≥ 0), vzorkovaná fs
    origin … index počátku šablony (čas zarovnání úderu)
    Vrací časy v sekundách relativně k origin.
    """
    ev = Events()
    n = len(env)
    if n < 16:
        return ev
    eps = 1e-12
    # Obálka snímače je zvlněná (rezonance stojánku se navzájem „tlučou", perioda ~0,5 ms).
    # Špičkový držák (okamžitý náběh, pomalý pokles τ≈0,7 ms — jako „smooth()" v tg) zvlnění
    # potlačí, ale čelo nového zvuku nechá ostré: přesně to, co je potřeba pro nástupy.
    env = peak_hold(env, fs, 0.0007)
    L = 20.0 * np.log10(np.maximum(env, eps))
    a, b = noise_region
    a, b = max(0, a), min(n, b)
    if b - a < 8:
        return ev
    noise = float(np.median(L[a:b]))
    peak = float(np.max(L))
    ev.noise_db, ev.peak_db = noise, peak
    if peak - noise < 12.0:
        return ev

    d = max(2, int(round(0.00030 * fs)))          # skok se měří přes 0,3 ms
    rise = np.full(n, -np.inf)
    rise[d:] = L[d:] - L[:-d]
    # vrcholy „skoků" obálky = nástupy jednotlivých zvuků
    min_sep = max(2, int(round(0.0006 * fs)))
    cand, _ = sps.find_peaks(np.where(np.isfinite(rise), rise, -1e9), height=3.0, distance=min_sep)
    events = []
    for p in cand:
        foot = _onset_time(env, p, d)
        if foot is None:
            continue
        lo = max(0, p - d)
        hi = min(n, p + 2 * d + 1)
        base = float(L[lo])
        top = float(np.max(L[p:hi]))
        if top - base < 3.0:
            continue
        jump_lin = 10 ** (top / 20.0) - 10 ** (base / 20.0)
        events.append((foot, top, jump_lin, top - base))
    if not events:
        return ev
    ev.all = [(f - origin) / fs for f, *_ in events]
    ev.cand = [((f - origin) / fs, top - noise, jd) for f, top, _, jd in events]

    t_min = lift_time(AMP_MAX, lift_angle, period_beat) * fs
    t_max = lift_time(AMP_MIN, lift_angle, period_beat) * fs
    # 3. zvuk (dopad) = hlasitý nástup s největším POMĚRNÝM skokem (dB); zvlnění na vrcholu silného
    # zvuku má velký skok lineárně, ale malý v dB. Musí před ním v rozsahu možných zdvihových časů
    # ležet 1. zvuk (odjištění) = NEJDŘÍVĚJŠÍ zřetelný nástup v tom rozsahu.
    def unlock_for(d):
        pool = [e for e in events if d[0] - t_max <= e[0] <= d[0] - t_min]
        # průměr přes desítky úderů má šum hladký → 6 dB nad šumem je už skutečný zvuk
        ok = [e for e in pool if e[1] >= noise + 6.0 and e[3] >= 4.0]
        return ok[0] if ok else None

    loud = sorted((e for e in events if e[1] >= peak - 10.0), key=lambda e: -e[3])
    first = drop = None
    for d in loud:
        u = unlock_for(d)
        if u is not None:
            first, drop = u, d
            break
    if first is None:
        # bez dvojice: aspoň první zřetelný zvuk (pro osciloskop)
        for e in events:
            if e[1] >= noise + 10.0:
                ev.unlock = (e[0] - origin) / fs
                break
        return ev
    ev.unlock = (first[0] - origin) / fs
    ev.drop = (drop[0] - origin) / fs
    between = [e for e in events if first[0] < e[0] < drop[0]]
    if between:
        imp = max(between, key=lambda e: e[2])
        ev.impulse = (imp[0] - origin) / fs
    return ev


def peak_hold(x: np.ndarray, fs: float, tau: float) -> np.ndarray:
    """Okamžitý náběh, exponenciální pokles s časovou konstantou tau [s]."""
    # h[i] = max_j≤i x[j]·dec^(i−j)  ⇔  kumulativní maximum v logaritmické doméně
    return _peak_hold_stream(x, math.exp(-1.0 / (tau * fs)), 0.0)


def _peak_hold_stream(x: np.ndarray, dec: float, last: float) -> np.ndarray:
    """peak_hold po blocích: h[i] = max(x[i], dec·h[i−1]) s počátečním stavem last."""
    x = np.asarray(x, dtype=np.float64)
    out = np.empty(len(x))
    ld = math.log(dec)
    CH = 2048                       # po kusech, ať exp() nepřeteče
    for s in range(0, len(x), CH):
        seg = x[s:s + CH]
        i = np.arange(1, len(seg) + 1)
        lg = np.log(np.maximum(seg, 1e-300)) - i * ld
        carry = math.log(max(last, 1e-300))
        h = np.exp(np.maximum(np.maximum.accumulate(lg), carry) + i * ld)
        out[s:s + len(seg)] = h
        last = float(h[-1])
    return out


def _onset_time(env: np.ndarray, p: int, d: int) -> Optional[float]:
    """
    Začátek zvuku nezávislý na hladině pozadí: od obálky se odečte doznívání předchozího zvuku
    (úroveň těsně před skokem), čelo vlastního přírůstku se proloží přímkou mezi 20 % a 60 %
    jeho maxima a protáhne se k nule. Stejná definice pro tichý 1. zvuk i pro dopad do doznívání,
    takže konstantní zpoždění filtrů se v rozdílu (zdvihovém čase) odečte.
    """
    # Strmost lineární obálky nezávisí na tom, jak silné doznívání pod zvukem leží (to klesá pomalu),
    # takže čelo zvuku = místo, kde derivace obálky naroste na 30 % svého maxima pro daný zvuk.
    # Tichý 1. zvuk i dopad do doznívání mají stejný tvar náběhu → stejná definice, chyby se odečtou.
    n = len(env)
    a = max(1, p - 3 * d)
    b = min(n - 1, p + 2 * d)
    if b - a < 3:
        return None
    der = np.diff(env[a - 1:b + 1].astype(np.float64))     # der[i] ~ env[a+i] − env[a+i−1]
    m = int(np.argmax(der))
    top = float(der[m])
    if top <= 0:
        return None
    lvl = 0.30 * top
    j = m
    while j > 0 and der[j] > lvl:
        j -= 1
    if der[j] > lvl:            # okno začalo už uprostřed náběhu
        return float(a + j)
    y0, y1 = der[j], der[j + 1]
    frac = (lvl - y0) / (y1 - y0) if y1 != y0 else 0.0
    return a + j + frac - 0.5


# ─────────────────────────────────────────────────────────────────────────────
#  Přímka přes časy úderů
# ─────────────────────────────────────────────────────────────────────────────

def fit_beats(k: np.ndarray, t: np.ndarray, odd: np.ndarray) -> Optional[tuple[float, float, float, np.ndarray, float]]:
    """
    t ≈ a + T·k + c·odd, robustně (2× vyřadí odlehlé). Vrací (T, c, a, maska_ok, rms_reziduí).
    """
    if len(k) < 6:
        return None
    k = k.astype(np.float64)
    t = t.astype(np.float64)
    odd = odd.astype(np.float64)
    k0 = k.mean()
    mask = np.ones(len(k), dtype=bool)

    def solve(mask):
        X = np.column_stack((np.ones(mask.sum()), k[mask] - k0, odd[mask]))
        if np.ptp(odd[mask]) == 0:
            X = X[:, :2]
        return np.linalg.lstsq(X, t[mask], rcond=None)[0]

    sol = None
    for _ in range(3):
        if mask.sum() < 6:
            return None
        sol = solve(mask)
        pred = sol[0] + sol[1] * (k - k0) + (sol[2] * odd if len(sol) == 3 else 0.0)
        res = t - pred
        mad = float(np.median(np.abs(res[mask] - np.median(res[mask])))) * 1.4826
        thr = max(5.0 * mad, 40e-6)
        new = np.abs(res) <= thr
        if (new == mask).all():
            break
        # Pozn.: když se maska nestihne ustálit (3 průchody), vrací se přímka z předchozí masky
        # a maska nová. Nekonverguje to jen u velmi rozptýlených úderů (MAD ~ stovky µs), kde
        # přepočet nic nezpřesní (ověřeno zátěží) — nechává se tak.
        mask = new
    T = float(sol[1])
    c = float(sol[2]) if len(sol) == 3 else 0.0
    a = float(sol[0] - sol[1] * k0)
    pred = a + T * k + c * odd
    rms = float(np.sqrt(np.mean((t[mask] - pred[mask]) ** 2))) if mask.any() else 0.0
    return T, c, a, mask, rms


# ─────────────────────────────────────────────────────────────────────────────
#  Analyzátor
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class Settings:
    bph: object = "auto"            # "auto" nebo int
    lift_angle: float = 52.0
    avg_seconds: float = 8.0
    amp_cal_offset: float = 0.0
    filter: str = "standard"
    gain_db: float = 0.0
    rate_cal: float = 0.0           # s/den: korekce krystalu zvukové karty (jako Rate Correction ve WOS)


class Analyzer:
    """Průběžné měření. feed() s bloky zvuku; výsledky přes result(), beats_since(), scope()."""

    DEC_TARGET = 8000.0          # podvzorkovaná obálka (hrubé hledání, BPH)
    SNIP_TARGET = 48000.0        # frekvence uložených obálek úderů pro průměrování
    MAX_STORED = 1600            # max. uložených úderů (≈ 3 min při 28800)
    amp_every = 1.0              # [s] jak často přepočítat tvar úderu / amplitudu při živém měření

    def __init__(self, sr: int, settings: Optional[Settings] = None):
        self.sr = int(sr)
        self.s = settings or Settings()
        self._build_filters()
        self.reset()

    # ── nastavení ───────────────────────────────────────────────────────────
    def _build_filters(self) -> None:
        sr = self.sr
        lo, hi = FILTERS.get(self.s.filter, FILTERS["standard"])
        hi = min(hi, 0.45 * sr)
        self._sos_bp = sps.butter(4, [lo, hi], btype="bandpass", fs=sr, output="sos")
        self._sos_env = sps.butter(2, min(3000.0, 0.2 * sr), fs=sr, output="sos")
        self._zi_bp = sps.sosfilt_zi(self._sos_bp) * 0.0
        self._zi_env = sps.sosfilt_zi(self._sos_env) * 0.0
        self.D = max(1, int(round(sr / self.DEC_TARGET)))
        self.fs_dec = sr / self.D
        self.SD = max(1, int(round(sr / self.SNIP_TARGET)))
        self.fs_snip = sr / self.SD

    def update_settings(self, **kw) -> None:
        refilter = "filter" in kw and kw["filter"] != self.s.filter
        rebph = "bph" in kw and kw["bph"] != self.s.bph
        for key, v in kw.items():
            setattr(self.s, key, v)
        self._amp_at = None
        if refilter:
            self._build_filters()
            self.reset()
        elif rebph:
            # jen nový zámek, zvuk v paměti i časová osa zůstávají (API: změna BPH měření nemaže;
            # reset() by vrátil `now` na 0 a rozbil běžící měření polohy)
            self.unlock_tracking()
            self.bph = None
            self._amp_cache = None
            self._class_off = {True: 0.0, False: 0.0}
            self._off_slope = (0.0, 0.0)
            self._search_after = 0.0

    # ── stav ────────────────────────────────────────────────────────────────
    def reset(self) -> None:
        sr = self.sr
        self.n = 0                                   # zpracované vzorky
        self.env = Ring(int(sr * 3.0))               # plná obálka (průměrný tvar, amplituda)
        self.flux = Ring(int(sr * 3.0))              # síla nástupu (časování úderů)
        self._ph_dec = math.exp(-1.0 / (0.0007 * sr))
        self._ph_last = 0.0
        # „odrušená" obálka: lineární predikce odstraní doznívání stojánku (viz _lpc_estimate)
        self.bpr = Ring(int(sr * 1.5))
        self.renv = Ring(int(sr * 3.0))
        self._lpc: Optional[np.ndarray] = None
        self._lpc_tail = np.zeros(LPC_ORDER)
        self._lpc_next = 1.0
        self._zi_renv = sps.sosfilt_zi(self._sos_env) * 0.0
        self.denv = Ring(int(self.fs_dec * 12.0) + 1)  # podvzorkovaná obálka (BPH)
        self._dec_carry = np.zeros(0, dtype=np.float32)
        self.rawpk = Ring(int(self.fs_dec * 3.0) + 1)  # špička |vstupu| po blocích D vzorků (přebuzení)
        self._pk_carry = np.zeros(0, dtype=np.float32)
        self.locked = False
        self.bph: Optional[int] = None
        self.T: Optional[float] = None               # odhad skutečného intervalu úderu [s]
        self.beats: deque[Beat] = deque(maxlen=self.MAX_STORED)
        self.k_next = 0
        self.t_last: Optional[float] = None
        self.misses = 0
        self.tpl: dict[bool, Optional[np.ndarray]] = {True: None, False: None}
        self.tpl_n = {True: 0, False: 0}
        self.pre = self.post = 0                     # vzorků před / za počátkem šablony
        self.lock_id = 0
        self._search_after = 0.0
        self.level_hist: deque[tuple[float, float]] = deque(maxlen=64)
        self.clip_hist: deque[tuple[float, bool]] = deque(maxlen=64)
        self.noise_env = None
        self._class_off = {True: 0.0, False: 0.0}    # posun počátku šablony → střed zdvihu [s]
        self._last_scope = None
        self._amp_cache = None
        self.window_start_t: Optional[float] = None  # režim „od času" (měření polohy)
        self._amp_at = None
        self._off_slope = (0.0, 0.0)
        self._amp_mode = "env"

    def unlock_tracking(self) -> None:
        self.locked = False
        self.beats.clear()
        self.tpl = {True: None, False: None}
        self.tpl_n = {True: 0, False: 0}
        self.t_last = None
        self.misses = 0
        self.lock_id += 1

    @property
    def now(self) -> float:
        return self.n / self.sr

    # ── vstup ───────────────────────────────────────────────────────────────
    def feed(self, x: np.ndarray) -> list[Beat]:
        x = np.asarray(x, dtype=np.float64)
        if self.s.gain_db:
            x = x * (10 ** (self.s.gain_db / 20.0))
        if len(x) == 0:
            return []
        t_now = (self.n + len(x)) / self.sr
        self.level_hist.append((t_now, float(np.max(np.abs(x)))))
        self.clip_hist.append((t_now, bool(np.max(np.abs(x)) >= CLIP_LEVEL)))
        bp, self._zi_bp = sps.sosfilt(self._sos_bp, x, zi=self._zi_bp)
        e, self._zi_env = sps.sosfilt(self._sos_env, np.abs(bp), zi=self._zi_env)
        e = np.maximum(e, 0.0)
        # „síla nástupu": kladná derivace špičkově držené obálky. Ostré špičky na začátcích zvuků,
        # nezávislé na doznívání a na tom, jak hlasitý je který zvuk → přesné časování úderu.
        ph = _peak_hold_stream(e, self._ph_dec, self._ph_last)
        fl = np.diff(np.concatenate(([self._ph_last], ph)))
        self._ph_last = float(ph[-1])
        self.flux.push(np.maximum(fl, 0.0).astype(np.float32))
        e = e.astype(np.float32)
        self.env.push(e)
        self.bpr.push(bp.astype(np.float32))
        if self.now + len(x) / self.sr >= self._lpc_next and self.bpr.end - self.bpr.start >= self.sr:
            # po neúspěchu (digitální ticho) zkusit brzy znovu, ne až za 10 s
            self._lpc_next = self.now + (10.0 if self._lpc_estimate() else 0.5)
        if self._lpc is not None:
            xin = np.concatenate((self._lpc_tail, bp))
            res = np.convolve(xin, self._lpc, mode="valid")[: len(bp)]
            self._lpc_tail = xin[-LPC_ORDER:]
            re, self._zi_renv = sps.sosfilt(self._sos_env, np.abs(res), zi=self._zi_renv)
            self.renv.push(np.maximum(re, 0.0).astype(np.float32))
        else:
            self._lpc_tail = np.concatenate((self._lpc_tail, bp))[-LPC_ORDER:]
            self.renv.push(np.zeros(len(bp), dtype=np.float32))
        # podvzorkování průměrem bloků (bez aliasu díky obálce)
        buf = np.concatenate((self._dec_carry, e))
        m = len(buf) // self.D
        if m:
            self.denv.push(buf[:m * self.D].reshape(m, self.D).mean(axis=1))
        self._dec_carry = buf[m * self.D:]
        pk = np.concatenate((self._pk_carry, np.abs(x).astype(np.float32)))
        mp = len(pk) // self.D
        if mp:
            self.rawpk.push(pk[:mp * self.D].reshape(mp, self.D).max(axis=1))
        self._pk_carry = pk[mp * self.D:]
        self.n += len(x)

        out: list[Beat] = []
        if not self.locked:
            if self.now >= self._search_after:
                self._try_lock()
        if self.locked:
            out = self._track()
        return out

    def _lpc_estimate(self) -> bool:
        """
        Koeficienty lineární predikce (řád LPC_ORDER) z poslední ~1 s signálu. Doznívání rezonancí
        stojánku je dokonale předvídatelné, nový zvuk (ráz) ne → chyba predikce = „odrušený" signál,
        v němž každý zvuk začíná ostrým rázem, i když leží v doznívání předchozího.
        """
        seg = self.bpr.get(self.bpr.end - self.sr, self.bpr.end)
        if seg is None:
            return False
        seg = seg.astype(np.float64)
        F = np.fft.rfft(seg, 2 * len(seg))
        r = np.fft.irfft(F * np.conj(F))[: LPC_ORDER + 1]
        if not r[0] > 1e-20:
            return False
        r[0] *= 1.0 + LPC_REG
        try:
            a = solve_toeplitz(r[:LPC_ORDER], r[1:LPC_ORDER + 1])
        except Exception:  # noqa: BLE001 — singulární matice = ticho, zkusíme příště
            return False
        if not np.all(np.isfinite(a)):
            return False
        # FIR filtr chyby predikce e[n] = x[n] − Σ a_k x[n−k]; np.convolve(xin, h, "valid") potřebuje
        # obrácené pořadí: h = [−a_N … −a_1, 1] → výstup pro poslední vzorek okna
        new = np.concatenate((-a[::-1], [1.0]))[::-1]
        self._lpc = new
        return True

    # ── BPH a zámek ─────────────────────────────────────────────────────────
    def _autocorr(self, seconds: float) -> Optional[tuple[np.ndarray, np.ndarray]]:
        n = int(seconds * self.fs_dec)
        b = self.denv.end
        a = b - n
        seg = self.denv.get(a, b)
        if seg is None:
            return None
        seg = seg.astype(np.float64)
        # bouchnutí (ruka, stůl) by autokorelaci přebila: ořez na 4× medián špiček
        blk = max(1, int(0.05 * self.fs_dec))
        peaks = np.array([seg[i:i + blk].max() for i in range(0, len(seg) - blk, blk)])
        if len(peaks) == 0:
            return None
        cap = 4.0 * float(np.median(peaks)) + 1e-12
        seg = np.minimum(seg, cap)
        seg = seg - seg.mean()
        win = np.ones(len(seg))
        tap = int(0.1 * self.fs_dec)
        if tap > 1:
            r = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, tap))
            win[:tap] = r
            win[-tap:] = r[::-1]
        seg *= win
        nfft = 1 << int(np.ceil(np.log2(2 * len(seg))))
        F = np.fft.rfft(seg, nfft)
        ac = np.fft.irfft(F * np.conj(F), nfft)[:len(seg)]
        if ac[0] <= 0:
            return None
        return ac / ac[0], seg

    def _bph_score(self, ac: np.ndarray, bph: int) -> Optional[float]:
        """
        Síla periodicity pro dané BPH: min(autokorelace u T, u 2T). Na 2T (tik→tik) je perioda přesná
        i při velké chybě úderu, proto tam musí ležet SKUTEČNÝ vrchol uvnitř okna. Bez toho sousední
        BPH (17280 vs. 18000 se liší jen o 4 %) „chytí" jen svah cizího vrcholu a vyhraje.
        """
        fs = self.fs_dec
        T = 3600.0 / bph
        w = 0.015 * T + 0.004
        i0, i1 = int((T - w) * fs), int((T + w) * fs) + 1
        if i1 >= len(ac) or i0 < 1:
            return None
        v1 = float(np.max(ac[i0:i1]))
        j0, j1 = int((2 * T - w) * fs), int((2 * T + w) * fs) + 1
        if j1 + 1 >= len(ac):
            return v1
        seg = ac[j0:j1]
        j = int(np.argmax(seg))
        if j == 0 or j == len(seg) - 1:      # maximum na kraji okna = svah, ne vrchol
            return 0.0
        return min(v1, float(seg[j]))

    def _sub_period_strong(self, ac: np.ndarray, bph: int, ref: float) -> bool:
        """Jsou údery i v T/2 nebo T/3? Pak má strojek ve skutečnosti 2× / 3× vyšší BPH."""
        fs = self.fs_dec
        for div in (2, 3):
            Ts = 3600.0 / bph / div
            w = 0.015 * Ts + 0.004
            i0, i1 = int((Ts - w) * fs), int((Ts + w) * fs) + 1
            if i0 < 1 or i1 >= len(ac):
                continue
            if float(np.max(ac[i0:i1])) >= max(0.25, 0.6 * ref):
                return True
        return False

    def detect_bph(self, ac: np.ndarray) -> Optional[int]:
        scores = {}
        for bph in STANDARD_BPH:
            v = self._bph_score(ac, bph)
            if v is not None:
                scores[bph] = v
        if not scores:
            return None
        best = max(scores.values())
        if best < 0.25:
            return None
        strong = [b for b, v in scores.items() if v >= 0.6 * best]
        return max(strong)

    def _try_lock(self) -> None:
        need = 4.0
        if self.now < need:
            return
        r = self._autocorr(need)
        if r is None:
            return
        ac, _ = r
        if self.s.bph == "auto":
            bph = self.detect_bph(ac)
        else:
            bph = int(self.s.bph)
            # ručně zvolené BPH: musí mít vlastní periodicitu a nesmí jít o podnásobek skutečného
            # (28800 změřené jako 14400 dá správný chod, ale amplitudu o desítky stupňů vedle)
            v = self._bph_score(ac, bph)
            if v is None or v < 0.2 or self._sub_period_strong(ac, bph, v):
                bph = None
        if bph is None:
            self._search_after = self.now + 0.5
            return
        T0 = 3600.0 / bph
        # Zpřesnění periody z autokorelace (parabolicky kolem vrcholu) u T; když tam vrchol není
        # (při velké chybě úderu je rozdvojený na T ± BE), tak u 2T, kde je vždy přesný.
        fs = self.fs_dec
        Tm = T0
        for mult in (1, 2):
            w = mult * (0.015 * T0) + 0.004
            i0, i1 = int((mult * T0 - w) * fs), int((mult * T0 + w) * fs) + 1
            if i0 < 1 or i1 + 1 >= len(ac):
                continue
            seg = ac[i0:i1]
            p = int(np.argmax(seg))
            if not 0 < p < len(seg) - 1:
                continue
            a_, b_, c_ = seg[p - 1], seg[p], seg[p + 1]
            den = a_ - 2 * b_ + c_
            Tc = (i0 + p + (0.5 * (a_ - c_) / den if den < 0 else 0.0)) / fs / mult
            if abs(Tc / T0 - 1) <= 0.015:
                Tm = Tc
                break
        self.bph = bph
        self.T = Tm
        self._setup_windows()
        # kotva: nejsilnější úder v posledních 1,5 T, který má celé okno k dispozici
        end = self.env.end - self.post - 1
        start = int(end - 1.5 * self.T * self.sr)
        seg_e = self.env.get(start, end)
        if seg_e is None:
            self._search_after = self.now + 0.5
            return
        anchor = start + int(np.argmax(seg_e))
        # Kotva nesmí být šum: když hodinky právě sundali, autokorelace přes 4 s ještě „vidí" staré údery,
        # ale poslední 1,5 T je ticho. Kotva musí být srovnatelná s typickou špičkou úderů v obálce.
        # Porovnává se v podvzorkované obálce přes STEJNÉ 4 s, ze kterých je autokorelace.
        dn = self.denv.get(self.denv.end - int(need * self.fs_dec), self.denv.end)
        if dn is not None:
            blk = max(1, int(self.T * self.fs_dec))
            pk = [float(dn[i:i + blk].max()) for i in range(0, len(dn) - blk + 1, blk)]
            recent = float(dn[-int(1.5 * blk) - 1:].max())
            if pk and recent < 0.25 * float(np.percentile(pk, 90)):
                self._search_after = self.now + 0.5
                return
        snip = self.env.get(anchor - self.pre, anchor + self.post)
        fsn = self.flux.get(anchor - self.pre, anchor + self.post)
        if snip is None or fsn is None:
            self._search_after = self.now + 0.5
            return
        self.unlock_tracking()
        self.locked = True
        self.tpl = {True: fsn.astype(np.float64), False: fsn.astype(np.float64)}
        self.tpl_n = {True: 1, False: 1}
        rs = self.renv.get(anchor - self.pre, anchor + self.post)
        b = Beat(k=0, t=anchor / self.sr, tic=True, corr=1.0, peak=float(snip.max()),
                 snip=self._snip_store(snip), rsnip=None if rs is None else self._snip_store(rs),
                 clip=self._clipped(anchor))
        self.beats.append(b)
        self.t_last = b.t
        self.k_next = 1
        self._pending_out = [b]

    def _setup_windows(self) -> None:
        T = 3600.0 / self.bph
        t_max = lift_time(AMP_MIN, self.s.lift_angle, T)
        self.pre = int(min(0.45 * T, t_max + 0.012) * self.sr)
        self.post = int(min(0.45 * T, t_max + 0.010) * self.sr)

    def _snip_store(self, snip: np.ndarray) -> np.ndarray:
        if self.SD == 1:
            return snip.astype(np.float32)
        m = len(snip) // self.SD
        return snip[:m * self.SD].reshape(m, self.SD).mean(axis=1).astype(np.float32)

    # ── sledování úderů ─────────────────────────────────────────────────────
    def _track(self) -> list[Beat]:
        out = getattr(self, "_pending_out", [])
        self._pending_out = []
        sr = self.sr
        while self.locked:
            T = self.T
            tic = (self.k_next % 2 == 0)
            steps = self.k_next - self.beats[-1].k if self.beats else 1
            t_pred = self.t_last + T * (self.k_next - self._k_last())
            w = 0.22 * T
            need_end = int((t_pred + w) * sr) + self.post + 4 * self.D + 2
            if need_end > self.env.end:
                break
            beat = self._detect(t_pred, w, tic)
            if beat is None:
                self.misses += 1
                self.k_next += 1
                if self.misses >= 12:
                    self.locked = False
                    self._search_after = self.now + 0.5
                    self.lock_id += 1
                    break
                continue
            self.misses = 0
            beat.k = self.k_next
            self.beats.append(beat)
            self.t_last = beat.t
            self.k_next += 1
            self._update_template(beat)
            self._update_period()
            out.append(beat)
            del steps
        return out

    def _k_last(self) -> int:
        return self.beats[-1].k if self.beats else 0

    def _detect(self, t_pred: float, w: float, tic: bool) -> Optional[Beat]:
        sr, D = self.sr, self.D
        tpl = self.tpl[tic]
        # hrubě: podvzorkovaná síla nástupu, rozmazaná na ~0,4 ms (široké povodí, žádné skoky o zvlnění)
        c_pred = int(t_pred * sr)
        a = c_pred - int(w * sr) - self.pre
        b = c_pred + int(w * sr) + self.post
        seg = self.flux.get(a, b)
        if seg is None or tpl is None:
            return None
        seg = seg.astype(np.float64)
        m = len(seg) // D
        kc = np.ones(max(1, int(round(0.0004 * self.fs_dec))))
        segd = np.convolve(seg[:m * D].reshape(m, D).sum(axis=1), kc, mode="same")
        mt = len(tpl) // D
        tpld = np.convolve(tpl[:mt * D].reshape(mt, D).sum(axis=1), kc, mode="same")
        if len(segd) <= len(tpld):
            return None
        r = _ncc(segd, tpld)
        i = int(np.argmax(r))
        if r[i] < 0.3:
            return None
        # jemně: plná frekvence ± 2 podvzorky, síla nástupu rozmazaná na 0,1 ms (hladký vrchol korelace)
        lag0 = i * D
        lo = max(0, lag0 - 2 * D)
        hi = min(len(seg) - len(tpl), lag0 + 2 * D)
        if hi <= lo:
            return None
        kf = np.ones(max(1, int(round(0.0001 * sr))))
        fine_seg = np.convolve(seg[lo:hi + len(tpl)], kf, mode="same")
        rf = _ncc(fine_seg, np.convolve(tpl, kf, mode="same"))
        j = int(np.argmax(rf))
        frac = 0.0
        if 0 < j < len(rf) - 1:
            y0, y1, y2 = rf[j - 1], rf[j], rf[j + 1]
            den = y0 - 2 * y1 + y2
            if den < 0:
                frac = 0.5 * (y0 - y2) / den
        lag = lo + j + frac
        origin = a + lag + self.pre          # absolutní index počátku šablony
        snip = _shift_extract(self.env, origin, self.pre, self.post)
        if snip is None:
            return None
        peak = float(np.max(snip))
        rs = _shift_extract(self.renv, origin, self.pre, self.post) if self._lpc is not None else None
        return Beat(k=-1, t=origin / sr, tic=tic, corr=float(rf[j]), peak=peak, snip=self._snip_store(snip),
                    rsnip=None if rs is None else self._snip_store(rs), clip=self._clipped(origin))

    def _clipped(self, origin: float) -> bool:
        """Dosáhl vstup v okně úderu [origin−pre, origin+post) meze převodníku?"""
        i0 = int((origin - self.pre) // self.D)
        i1 = int((origin + self.post) // self.D) + 1
        seg = self.rawpk.get(max(i0, self.rawpk.start), min(i1, self.rawpk.end))
        return seg is not None and len(seg) > 0 and float(seg.max()) >= CLIP_LEVEL

    def _update_template(self, beat: Beat) -> None:
        # šablona v plné frekvenci = klouzavý průměr zarovnaných úderů dané třídy
        if beat.corr < 0.5:
            return
        snip = _shift_extract(self.flux, beat.t * self.sr, self.pre, self.post)
        if snip is None:
            return
        n = self.tpl_n[beat.tic]
        alpha = 1.0 / (n + 1) if n < 16 else 1.0 / 16
        self.tpl[beat.tic] = (1 - alpha) * self.tpl[beat.tic] + alpha * snip
        self.tpl_n[beat.tic] = n + 1

    def _update_period(self) -> None:
        recent = list(self.beats)[-96:]
        if len(recent) < 8:
            if len(recent) >= 3:
                d = np.diff([b.t for b in recent]) / np.diff([b.k for b in recent])
                self.T = float(np.median(d))
            return
        k = np.array([b.k for b in recent])
        t = np.array([b.t for b in recent])
        odd = (k % 2).astype(float)
        f = fit_beats(k, t, odd)
        if f is not None and abs(f[0] / (3600.0 / self.bph) - 1) < 0.02:
            self.T = f[0]

    # ── výsledky ─────────────────────────────────────────────────────────────
    def _window(self) -> list[Beat]:
        if not self.beats:
            return []
        t_end = self.beats[-1].t
        t0 = self.window_start_t if self.window_start_t is not None else t_end - self.s.avg_seconds
        return [b for b in self.beats if b.t >= t0]

    def class_average(self, beats: list[Beat], tic: bool, attr: str = "snip") -> Optional[np.ndarray]:
        sel = [b for b in beats if b.tic == tic and b.ok and b.corr >= 0.5 and not b.clip
               and getattr(b, attr) is not None]
        if len(sel) < 3:
            return None
        peaks = np.array([b.peak for b in sel])
        med = float(np.median(peaks))
        # bouchnutí a vynechávky pryč (špička mimo 0,4–2,5× mediánu)
        sel = [b for b in sel if 0.4 * med <= b.peak <= 2.5 * med]
        if len(sel) < 3:
            return None
        L = min(len(getattr(b, attr)) for b in sel)
        S = np.stack([getattr(b, attr)[:L] for b in sel])
        if len(sel) < 5:
            return S.mean(axis=0)
        # oříznutý průměr po vzorcích (nejvyšších 20 % pryč, jako tg): klepnutí do stolu nebo cvaknutí
        # v jednom úderu tak nevytvoří v průměrném tvaru „zvuk", který by se spletl s odjištěním
        S.sort(axis=0)
        keep = max(3, int(round(0.8 * len(sel))))
        return S[:keep].mean(axis=0)

    def analyze_amplitude(self, beats: list[Beat]) -> dict:
        """
        Zvuky se hledají ve dvou obálkách: odrušené (bez doznívání stojánku — přesná, ale citlivější
        na šum) a běžné. Pro oba typy úderu se vždy použije STEJNÁ obálka, aby posun tik/tak
        (chyba úderu) nevznikl jen z toho, že každý byl změřen jinak.
        """
        T = 3600.0 / self.bph
        Tt = self.T or T
        fs = self.fs_snip
        origin = int(round(self.pre / self.SD))
        nr = (0, max(8, int(0.35 * origin)))       # šum: začátek okna, dávno před odjištěním

        def run(attr: str) -> dict:
            out = {}
            for tic in (True, False):
                avg = self.class_average(beats, tic, attr)
                if avg is None:
                    out[tic] = (None, None)
                    continue
                ev = find_events(avg, fs, origin, Tt, self.s.lift_angle, nr)
                amp = None
                if ev.unlock is not None and ev.drop is not None:
                    amp = amplitude_from_lift(ev.drop - ev.unlock, self.s.lift_angle, Tt)
                    if amp is not None and not (AMP_MIN <= amp <= AMP_MAX):
                        amp = None
                out[tic] = (ev, amp)
            return out

        def good(r: dict) -> int:
            a1, a2 = r[True][1], r[False][1]
            if a1 is not None and a2 is not None:
                return 2 if abs(a1 - a2) <= 25.0 else 1
            return 1 if (a1 is not None or a2 is not None) else 0

        plain = run("snip")
        chosen, mode = plain, "env"
        if self._lpc is not None:
            clean = run("rsnip")
            snr_ok = all(clean[t][0] is not None and clean[t][0].peak_db is not None
                         and clean[t][0].peak_db - clean[t][0].noise_db >= 12.0 for t in (True, False))
            if snr_ok and good(clean) >= good(plain):
                # Odrušená obálka má větší šum: tichý 1. zvuk v ní může zapadnout a za odjištění se
                # pak vezme impuls (zdvih vyjde kratší, amplituda o ~100° vyšší). Běžná obálka ho
                # najde spolehlivěji → když dává znatelně delší zdvih, dohledá se odjištění v odrušené
                # obálce u jejího času; když tam není, platí běžná obálka.
                fixed = {}
                for t in (True, False):
                    ev_c, a_c = clean[t]
                    ev_p, a_p = plain[t]
                    fixed[t] = (ev_c, a_c)
                    if not (ev_c and ev_p and ev_c.drop is not None and ev_p.drop is not None
                            and ev_c.unlock is not None and ev_p.unlock is not None):
                        continue
                    lift_c = ev_c.drop - ev_c.unlock
                    lift_p = ev_p.drop - ev_p.unlock
                    if lift_p <= 1.12 * lift_c:
                        continue
                    want = ev_c.drop - lift_p
                    near = [c for c in ev_c.cand if abs(c[0] - want) <= 0.0008 and c[1] >= 3.0]
                    if not near:
                        fixed = None
                        break
                    u = min(near, key=lambda c: abs(c[0] - want))[0]
                    ev_c.unlock = u
                    a_new = amplitude_from_lift(ev_c.drop - u, self.s.lift_angle, Tt)
                    fixed[t] = (ev_c, a_new if a_new is not None and AMP_MIN <= a_new <= AMP_MAX else None)
                if fixed is not None:
                    chosen, mode = fixed, "lpc"
        self._amp_mode = mode
        out = {}
        for tic in (True, False):
            ev, amp = chosen[tic]
            out[tic] = (ev, self.class_average(beats, tic, "snip"), amp)
            if ev is not None and mode == "lpc" and plain[tic][0] is not None:
                ev.noise_db, ev.peak_db = plain[tic][0].noise_db, plain[tic][0].peak_db
        return out

    def _ref_offsets(self, amp: dict) -> tuple[dict, str]:
        return self._ref_offsets_fs(amp, self.fs_snip)

    @staticmethod
    def _ref_offsets_fs(amp: dict, fs: float) -> tuple[dict, str]:
        """Posun počátku šablony k referenčnímu bodu úderu, stejný druh bodu pro tik i tak."""
        ev_t, ev_c = amp[True][0], amp[False][0]
        # Tik a tak mají stejnou stavbu zvuku → jejich vzájemný posun dá korelace průměrných tvarů
        # (na mikrosekundy). Slouží jako kontrola nalezených zvuků i jako záloha, když je najít nejde.
        a_t, a_c = amp[True][1], amp[False][1]
        lag = _shape_lag(a_t, a_c, fs) if a_t is not None and a_c is not None and fs else None
        if ev_t and ev_c and None not in (ev_t.unlock, ev_t.drop, ev_c.unlock, ev_c.drop) \
                and amp[True][2] is not None and amp[False][2] is not None \
                and abs(amp[True][2] - amp[False][2]) <= TIC_TOC_MAX_DIFF:
            c_t, c_c = 0.5 * (ev_t.unlock + ev_t.drop), 0.5 * (ev_c.unlock + ev_c.drop)
            if lag is None or abs((c_c - c_t) - lag) <= 0.00035:
                return {True: c_t, False: c_c}, "center"
        if lag is not None:
            return {True: 0.0, False: lag}, "shape"
        return {True: 0.0, False: 0.0}, "none"

    def result(self) -> Result:
        res = Result()
        if not self.locked and not self.beats:
            return res
        beats = self._window()
        if len(beats) < 6 or self.bph is None:
            res.beats = len(beats)
            return res
        T_nom = 3600.0 / self.bph
        # Tvar úderu (amplituda, posuny tik/tak) se mění pomalu → stačí ho přepočítat jednou za
        # `amp_every` s; chod a chyba úderu z přímky se počítají pokaždé (levné).
        cached = getattr(self, "_amp_at", None)
        if self.amp_every > 0 and cached is not None and self._amp_cache is not None \
                and self.now - cached[0] < self.amp_every and cached[1] == self.lock_id \
                and cached[2] == self.window_start_t:
            amp = self._amp_cache
            off = self._class_off
            slope, t_c = self._off_slope
            return self._finish_result(res, beats, amp, off, slope, t_c, T_nom)
        amp = self.analyze_amplitude(beats)
        mode = self._amp_mode
        self._amp_cache = amp
        self._amp_at = (self.now, self.lock_id, self.window_start_t)
        off, kind = self._ref_offsets(amp)
        self._class_off = off
        # Referenční bod úderu = STŘED ZDVIHU (půl cesty mezi odjištěním a dopadem) = průchod setrvačky
        # klidovou polohou. Na rozdíl od samotného odjištění nezávisí na amplitudě, takže chod ani
        # chyba úderu neujíždějí, když amplituda během měření klesá nebo se tik a tak liší.
        # Údery se zarovnávají hlavně podle nejhlasitějšího zvuku; jak se při změně amplitudy posouvá
        # vůči středu, se změří v kratších úsecích okna a proloží přímkou.
        slope, t_c = 0.0, 0.0
        if kind == "center" and len(beats) >= 48:
            span = beats[-1].t - beats[0].t
            m = int(min(4, max(1, span // 3.0)))
            if m >= 2:
                pts = []
                n_b = len(beats)
                for s in range(m):
                    sub = beats[s * n_b // m:(s + 1) * n_b // m]
                    sa = self.analyze_amplitude(sub)
                    if self._amp_mode != mode:
                        continue
                    so, sk = self._ref_offsets(sa)
                    if sk != "center":
                        continue
                    tm = 0.5 * (sub[0].t + sub[-1].t)
                    for tic in (True, False):
                        if abs(so[tic] - off[tic]) < 0.0015:
                            pts.append((tm, so[tic] - off[tic]))
                self._amp_mode = mode
                if len(pts) >= 4:
                    P = np.array(pts)
                    t_c = float(P[:, 0].mean())
                    A_ = np.column_stack((np.ones(len(P)), P[:, 0] - t_c))
                    sol, *_ = np.linalg.lstsq(A_, P[:, 1], rcond=None)
                    slope = float(sol[1])
                    resid = P[:, 1] - A_ @ sol
                    sxx = float(np.sum((P[:, 0] - t_c) ** 2))
                    se = math.sqrt(float(np.sum(resid ** 2)) / max(1, len(P) - 2) / sxx) if sxx > 0 else 1.0
                    # jen průkazný trend v rozumných mezích (±50 µs/s ≈ amplituda ±3°/s); jinak je to šum
                    if abs(slope) < 3.0 * se or abs(slope) > 5e-5:
                        slope = 0.0
        self._off_slope = (slope, t_c)
        return self._finish_result(res, beats, amp, off, slope, t_c, T_nom)

    def _finish_result(self, res: Result, beats: list, amp: dict, off: dict, slope: float, t_c: float,
                       T_nom: float) -> Result:
        k = np.array([b.k for b in beats])
        t = np.array([b.t + off[b.tic] + slope * (b.t - t_c) for b in beats])
        odd = (k % 2).astype(float)
        f = fit_beats(k, t, odd)
        if f is None:
            res.beats = len(beats)
            return res
        T, c, a, mask, rms = f
        for b, m in zip(beats, mask):
            b.ok = bool(m)
        if abs(T / T_nom - 1.0) > MAX_RATE_DEV:
            # perioda neodpovídá zvolenému BPH (sousední BPH / ručně zadané špatně) → žádná čísla
            res.beats = int(mask.sum())
            res.amp_note = "Perioda neodpovídá BPH — zkontroluj nastavení BPH."
            return res
        res.period = T
        res.rate = 86400.0 * (T_nom / T - 1.0) + self.s.rate_cal
        res.beat_error = abs(c) * 1000.0
        res.residual_us = rms * 1e6
        res.beats = int(mask.sum())
        res.window_seconds = float(beats[-1].t - beats[0].t)

        # přebuzený vstup ořízne špičky → nástupy zvuků se posunou a amplituda vyjde špatně (o 10° i víc)
        clipped = sum(1 for b in beats if b.clip) / len(beats) > CLIP_MAX_FRACTION
        amps = {}
        for tic in (True, False):
            ev, _, a_ = amp[tic]
            if a_ is not None and AMP_MIN <= a_ <= AMP_MAX and not clipped:
                amps[tic] = a_ + self.s.amp_cal_offset
            if ev is not None and ev.unlock is not None and ev.drop is not None:
                if tic:
                    res.lift_ms_tic = (ev.drop - ev.unlock) * 1000
                else:
                    res.lift_ms_toc = (ev.drop - ev.unlock) * 1000
        res.amplitude_tic = amps.get(True)
        res.amplitude_toc = amps.get(False)
        if len(amps) == 2:
            if abs(amps[True] - amps[False]) <= TIC_TOC_MAX_DIFF:
                res.amplitude = (amps[True] + amps[False]) / 2
            else:
                res.amp_note = "Tik a tak dávají různou amplitudu — zkontroluj tvar na osciloskopu."
        elif len(amps) == 1:
            res.amplitude = next(iter(amps.values()))
            res.amp_note = "Amplituda jen z jednoho typu úderu."
        if clipped:
            res.amp_note = "Vstup je přebuzený — amplitudu nejde změřit, sniž zesílení."

        # kvalita: zachycené údery × shoda tvaru × SNR × stabilita (nejistota chodu z rozptylu úderů)
        span_k = beats[-1].k - beats[0].k + 1
        got = res.beats / max(1, span_k)
        kk = k[mask].astype(np.float64)
        sxx = float(np.sum((kk - kk.mean()) ** 2))
        n_ok = int(mask.sum())
        if sxx > 0 and n_ok > 3:
            se_T = rms * math.sqrt(n_ok / max(1, n_ok - 3)) / math.sqrt(sxx)
            res.rate_sd = 86400.0 * se_T / T
        stab_f = 1.0 if res.rate_sd is None else 0.3 + 0.7 / (1.0 + (res.rate_sd / 0.5) ** 2)
        corr = float(np.median([b.corr for b in beats]))
        snr = None
        for tic in (True, False):
            ev = amp[tic][0]
            if ev is not None and ev.peak_db is not None and ev.noise_db is not None:
                v = ev.peak_db - ev.noise_db
                snr = v if snr is None else min(snr, v)
        res.snr_db = snr
        snr_f = 1.0 if snr is None else float(np.clip((snr - 10.0) / 20.0, 0.0, 1.0))
        res.quality = int(round(100 * got * np.clip((corr - 0.3) / 0.6, 0, 1) * (0.5 + 0.5 * snr_f) * stab_f))
        return res

    def scope(self, step_ms: float = 0.05) -> Optional[dict]:
        """
        Průměrný tvar tiku a toku (dB, 0 = špička) na společné ose v ms, kde 0 = referenční bod
        úderu dané třídy (střed zdvihu). Formát podle API.md → event „scope".
        """
        amp = self._amp_cache
        if not amp or self.bph is None:
            return None
        fs = self.fs_snip
        origin = self.pre / self.SD
        lifts = [(ev.drop - ev.unlock) for ev, _, _ in (amp[True], amp[False])
                 if ev is not None and ev.unlock is not None and ev.drop is not None]
        half = (max(lifts) / 2 * 1000.0) if lifts else 8.0
        lo_ms, hi_ms = -(half + 5.0), half + 14.0
        grid = np.round(np.arange(math.ceil(lo_ms / step_ms) * step_ms, hi_ms, step_ms), 4)
        out: dict = {"startMs": float(grid[0]), "stepMs": step_ms, "tic": None, "toc": None,
                     "ticMarks": None, "tocMarks": None, "liftMs": {"tic": None, "toc": None},
                     "noiseDb": None, "lastBeat": None, "mode": getattr(self, "_amp_mode", "env")}

        def to_db(x_ms: np.ndarray, vals: np.ndarray) -> list:
            v = np.interp(grid, x_ms, vals, left=np.nan, right=np.nan)
            pk = float(np.nanmax(v)) if np.any(np.isfinite(v)) else 0.0
            pk = pk or 1e-12
            db = 20 * np.log10(np.maximum(v / pk, 1e-4))
            return [-80.0 if not np.isfinite(d) else round(float(d), 1) for d in db]   # mimo záznam = ticho

        noise = []
        for tic in (True, False):
            ev, avg, _ = amp[tic]
            key = "tic" if tic else "toc"
            if avg is None:
                continue
            off = self._class_off.get(tic, 0.0)
            x_ms = (np.arange(len(avg)) - origin) / fs * 1000.0 - off * 1000.0
            out[key] = to_db(x_ms, avg)
            if ev is not None:
                def ms(v, off=off):
                    return None if v is None else round((v - off) * 1000.0, 3)
                out[key + "Marks"] = {"unlockMs": ms(ev.unlock), "impulseMs": ms(ev.impulse),
                                      "dropMs": ms(ev.drop), "events": [ms(v) for v in ev.all][:40]}
                if ev.unlock is not None and ev.drop is not None:
                    out["liftMs"][key] = round((ev.drop - ev.unlock) * 1000.0, 3)
                if ev.noise_db is not None and ev.peak_db is not None:
                    noise.append(ev.noise_db - ev.peak_db)
        if noise:
            out["noiseDb"] = round(float(max(noise)), 1)
        if self.beats:
            b = self.beats[-1]
            off = self._class_off.get(b.tic, 0.0)
            x_ms = (np.arange(len(b.snip)) - origin) / fs * 1000.0 - off * 1000.0
            out["lastBeat"] = {"tic": b.tic, "startMs": out["startMs"], "stepMs": step_ms,
                               "env": to_db(x_ms, b.snip.astype(np.float64))}
        return out


# ─────────────────────────────────────────────────────────────────────────────
#  Numerika
# ─────────────────────────────────────────────────────────────────────────────

def _ncc(seg: np.ndarray, tpl: np.ndarray) -> np.ndarray:
    """Normalizovaná křížová korelace (Pearson) pro všechny posuny 'valid'."""
    m = len(tpl)
    t = tpl - tpl.mean()
    tn = float(np.sqrt(np.sum(t * t))) or 1e-12
    num = np.correlate(seg, t, mode="valid")
    cs = np.concatenate(([0.0], np.cumsum(seg)))
    cs2 = np.concatenate(([0.0], np.cumsum(seg * seg)))
    s1 = cs[m:] - cs[:-m]
    s2 = cs2[m:] - cs2[:-m]
    var = np.maximum(s2 - s1 * s1 / m, 1e-18)
    return num / (np.sqrt(var) * tn)


def _shape_lag(a: np.ndarray, b: np.ndarray, fs: float) -> Optional[float]:
    """O kolik [s] je tvar b posunutý proti a (korelace log-obálek, ±6 ms, parabolicky zpřesněno)."""
    n = min(len(a), len(b))
    if n < 32:
        return None

    def prep(x):
        h = peak_hold(x[:n], fs, 0.0007)
        L = 20 * np.log10(np.maximum(h / (h.max() or 1.0), 1e-4))
        L = np.maximum(L, np.median(L))            # šum = konstanta
        return L - L.mean()

    A, B = prep(a), prep(b)
    m = int(0.006 * fs)
    if 2 * m + 8 > n:
        m = (n - 8) // 2
    lags = np.arange(-m, m + 1)
    cc = np.array([np.dot(A[max(0, -l):n - max(0, l)], B[max(0, l):n - max(0, -l)]) for l in lags])
    i = int(np.argmax(cc))
    if cc[i] <= 0:
        return None
    frac = 0.0
    if 0 < i < len(cc) - 1:
        y0, y1, y2 = cc[i - 1], cc[i], cc[i + 1]
        den = y0 - 2 * y1 + y2
        if den < 0:
            frac = 0.5 * (y0 - y2) / den
    return (lags[i] + frac) / fs


def _shift_extract(ring: Ring, origin: float, pre: int, post: int) -> Optional[np.ndarray]:
    """Úsek obálky [origin−pre, origin+post) se zlomkovým posunem (lineární interpolace)."""
    i0 = int(math.floor(origin)) - pre
    frac = origin - math.floor(origin)
    seg = ring.get(i0, i0 + pre + post + 1)
    if seg is None:
        return None
    seg = seg.astype(np.float64)
    return (1 - frac) * seg[:-1] + frac * seg[1:]


def analyze_signal(x: np.ndarray, sr: int, settings: Optional[Settings] = None,
                   block: float = 0.1, whole: bool = True) -> tuple[Analyzer, Result]:
    """Změří celý záznam (nahrávka / test). whole=True → okno = celý záznam od zámku."""
    an = Analyzer(sr, settings or Settings())
    step = int(block * sr)
    for i in range(0, len(x), step):
        an.feed(x[i:i + step])
    if whole and an.beats:
        an.window_start_t = an.beats[0].t - 1e-9
    return an, an.result()
