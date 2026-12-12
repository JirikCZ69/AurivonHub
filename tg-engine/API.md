# Aurivon TG Engine — rozhraní (kontrakt mezi měřicím jádrem a Hubem)

Měřicí jádro (Python, `tg-engine/`) běží na PC jako úloha přihlášeného uživatele (kvůli mikrofonu),
poslouchá **jen na `127.0.0.1:8302`** a každý požadavek musí mít hlavičku `x-aurivon-agent-key`
se stejným klíčem jako Hub (`HUB_AGENT_KEY` z `.env.local` Hubu). Požadavek s hlavičkou `Origin`
(tj. přímo z prohlížeče) jádro odmítne — prohlížeč mluví jen s Hubem.

Hub to zpřístupňuje přihlášenému uživateli přes `/api/tg/engine/<cesta>` (proxy, stejné cesty a těla).
Mikrofon se otevře jen při `POST /start` a zavře se sám, když 90 s nikdo nečte `/stream` ani nevolá API.

Všechny časy v JSON: sekundy (float) od startu poslechu, pokud není řečeno jinak; ms jen tam, kde to je v názvu.
Chybějící / neznámá hodnota = `null` (nikdy vymyšlené číslo).

## GET /status
```json
{
  "version": "1.0",
  "listening": true,
  "device": { "id": 15, "name": "Microphone (Realtek High Definition Audio)", "hostApi": "Windows WASAPI" },
  "sampleRate": 96000,
  "devices": [ { "id": 15, "name": "...", "hostApi": "Windows WASAPI", "defaultSampleRate": 96000 } ],
  "settings": {
    "deviceId": 15,              // null = výchozí
    "bph": "auto",               // "auto" | 12000 | 14400 | 17280 | 18000 | 19800 | 21600 | 25200 | 28800 | 36000 | 43200
    "liftAngle": 52.0,           // ° (28–72)
    "avgSeconds": 8,             // 2 | 4 | 8 | 16 | 30 | 60 — okno průměrování živých hodnot
    "ampCalOffset": 0.0,         // ° korekce amplitudy (−40…+40)
    "filter": "standard",        // "standard" (1,5–15 kHz) | "narrow" (3–10 kHz) | "wide" (0,4–20 kHz)
    "gainDb": 0                  // digitální zesílení vstupu (0–40 dB)
  },
  "recording": null | { "file": "20261212-143000_z36.wav", "seconds": 12.4, "maxSeconds": 120 },
  "error": null | "česky"     // poslední chyba zvukovky (např. mikrofon nejde otevřít)
}
```

## POST /start  · POST /stop  · POST /reset
`/start` otevře vstup (pokud už běží, nic). `/stop` zavře. `/reset` smaže naměřená data (nová měření od teď),
poslech běží dál. Odpověď: stejná jako `GET /status`. Chyba: `{ "error": "česky" }` s HTTP 4xx/5xx.

## POST /settings
Tělo: libovolná podmnožina `settings` výše. Neplatná hodnota → 400 `{ "error": "..." }`.
Změna zařízení restartuje vstup. Změna BPH nebo filtru začne měření znovu (čas od 0, zruší rozběhnuté měření polohy,
pošle se `relock`). Zdvihový úhel, průměrování a kalibrace měření nemažou (amplituda se přepočítá). Odpověď: `GET /status`.

## POST /capture
Tělo `{ "seconds": 20, "settleSeconds": 5 }` — měření jedné polohy: nejdřív smaže data,
`settleSeconds` počká (ustálení po otočení hodinek), pak měří přesně `seconds` sekund a výsledek zamrazí.
Průběh a výsledek jsou ve `state.capture` (viz stream). `POST /capture/cancel` zruší.

## GET /stream  (Server-Sent Events)
Události (každá `data:` je jeden JSON):

### `event: state` (≈ 8× za sekundu)
```json
{
  "t": 123.45,
  "listening": true,
  "status": "locked",           // "idle" | "no_signal" | "searching" | "locked" | "clipping" | "error"
  "message": "Měřím",           // česky, krátce, pro uživatele
  "levelDb": -23.4,             // špička vstupu za poslední 0,5 s v dBFS
  "snrDb": 31.2,                // tik vs. šum (null bez zámku)
  "bph": 28800, "bphAuto": true,
  "liftAngle": 52.0,
  "rate": 4.3,                  // s/den, null dokud není dost úderů
  "beatError": 0.4,             // ms
  "amplitude": 271.5,           // ° (průměr tic/toc), null když nejde změřit
  "amplitudeTic": 273.0, "amplitudeToc": 270.0,
  "quality": 92,                // 0–100: podíl zachycených úderů × shoda tvaru × SNR
  "beats": 64,                  // úderů v okně průměrování
  "windowSeconds": 8.0,         // kolik sekund dat okno skutečně pokrývá
  "residualUs": 18.0,           // rozptyl časů úderů kolem přímky (µs) — „jak je stopa tenká"
  "capture": null | {
    "phase": "settle" | "measure" | "done",
    "elapsed": 7.2, "seconds": 20, "settleSeconds": 5,
    "result": null | { "rate": 3.1, "beatError": 0.4, "amplitude": 268, "beats": 160, "quality": 95 }
  }
}
```

### `event: beats` (dávka nových úderů, ≈ 4× za sekundu)
```json
{ "beats": [ { "k": 1024, "t": 128.0021, "tic": true, "ok": true } ] }
```
`k` = pořadové číslo úderu od zámku (vynechaný úder posune `k`, takže jde kreslit stopa),
`t` = čas úderu (s, referenční bod = střed zdvihu), `tic` = sudý úder. `ok=false` = úder vyřazený jako odlehlý.
Pro papírovou stopu: `y_ms = (t − t_first − (k − k_first)·T_nom)·1000`, kde `T_nom = 3600/bph`.
Po `reset` nebo novém zámku přijde `event: relock` a `k` začíná znovu.

### `event: scope` (≈ 2× za sekundu)
Průměrný tvar tiku a toku za okno průměrování (to, co ukazuje osciloskop Watch-O-Scope):
```json
{
  "startMs": -8.0, "stepMs": 0.05,
  "tic": [ -62.1, ... ],        // obálka v dB (relativně, 0 = špička), délka N
  "toc": [ ... ],
  "ticMarks": { "unlockMs": -3.9, "impulseMs": -1.2, "dropMs": 3.8, "events": [ -3.9, -1.2, 3.8 ] },
  "tocMarks": { ... },          // null, když se zvuky nenašly
  "liftMs": { "tic": 7.7, "toc": 7.8 },
  "noiseDb": -55.0,
  "lastBeat": { "tic": true, "startMs": -8.0, "stepMs": 0.05, "env": [ ... ] },  // poslední jednotlivý úder
  "mode": "lpc"                 // "lpc" = zvuky nalezeny v odrušené obálce, "env" = v běžné
}
```
Osa 0 ms = střed zdvihu (polovina mezi odjištěním a dopadem). Pole jsou vždy čísla (dB), místo mimo
záznam = −80. `capture.elapsed` = sekundy od začátku ustálení (pro obě fáze).

### `event: history` (1× za sekundu)
`{ "t": 130.0, "rate": 4.1, "amplitude": 270.2, "beatError": 0.41 }` — pro graf vývoje.

## Nahrávky
- `POST /record/start` `{ "orderId": 36 | null, "seconds": 60 }` — uloží i posledních 10 s z paměti, max 120 s.
- `POST /record/stop` → `{ "file": "20261212-143000_z36.wav" }`
- `GET /recordings` → `[ { "file", "orderId", "createdAt", "seconds", "sampleRate", "bph", "result": {rate, beatError, amplitude, amplitudeTic, amplitudeToc, beats, quality, residualUs, windowSeconds, note} | null } ]`
  (`seconds` u nahrávky obsahuje i 10 s paměti před stiskem Nahrát; nahrávání skončí po `seconds` + 10 s.)
- `GET /recordings/<file>` → `audio/wav`
- `POST /recordings/<file>/analyze` `{ "liftAngle"?: 52, "bph"?: "auto" }` → `{ "result": {...}, "scope": {...} }`
- `DELETE /recordings/<file>`

Soubory: `C:\Aurivon\Timegrapher\nahravky\` (WAV float32 mono + `.json` s nastavením a výsledkem).
