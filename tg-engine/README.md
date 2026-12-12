# Aurivon TG Engine

Měřicí jádro timegrapheru pro Hub. Výpočet běží lokálně v Pythonu, stránka **Timegrapher** v Hubu je jen ovládání.
Rozhraní mezi nimi je v [API.md](API.md).

- Poslouchá jen na `127.0.0.1:8302`. Každý požadavek musí mít klíč `HUB_AGENT_KEY` z `../.env.local`.
  Požadavky přímo z prohlížeče (s hlavičkou `Origin`) jádro odmítne.
- Spouští ho úloha **Aurivon TG Engine** při přihlášení uživatele přes `run_engine.ps1`, která ho po pádu znovu
  spustí. Nemůže to být služba, protože potřebuje přístup k mikrofonu. Mikrofon se otevře až po Start v Hubu a sám
  se zavře 90 s potom, co stránku nikdo nemá otevřenou.
- Python je z venvu AurivonTG: `C:\Aurivon\Timegrapher\.venv-win` (numpy, scipy, sounddevice).
- Data jsou v `C:\Aurivon\Timegrapher\`: `tg_engine_settings.json`, `tg_engine.log` a nahrávky v `nahravky\`
  (WAV float32 + JSON).

## Jak měří (`tg_engine/dsp.py`)
1. **Obálka:** pásmová propust (výchozí 1,5–15 kHz), pak |x| a dolní propust 3 kHz.
2. **„Odrušená" obálka:** lineární predikce řádu 32 odstraní doznívání stojánku. Každý zvuk pak začíná ostrým rázem,
   i když leží v dozvuku předchozího. To je hlavní rozdíl proti AurivonTG, kde se zvuky slévaly.
3. **BPH:** autokorelace obálky. Vybere se nejvyšší standardní BPH se silnou periodou (lze i nastavit ručně).
4. **Údery:** korelace „síly nástupu" se šablonou, zvlášť pro tik a pro tak, s přesností v µs.
5. **Chod a chyba úderu:** přímka metodou nejmenších čtverců přes okno průměrování (jako Watch-O-Scope),
   s vyřazením odlehlých úderů. Referenční bod je **střed zdvihu**, takže výsledek nezávisí na změnách amplitudy.
6. **Amplituda:** v průměrném tvaru tiku i toku (oříznutý průměr, klepnutí nevadí) se najde 1. zvuk (odjištění)
   a 3. zvuk (dopad). Ze zdvihového času se amplituda spočítá přesným vzorcem `A = LA / (2·sin(π·t·BPH/7200))`.
   Kontroly: tik a tak musí sedět na sebe (korelace tvarů) a dát podobnou amplitudu. Když nesedí, zobrazí se „—",
   nikdy vymyšlené číslo.

## Testy
```powershell
cd "C:\Aurivon\Aurivon Hub\tg-engine"; python -m pytest tests -q -p no:cacheprovider
```
- `tests/stress.py [počet] [seed]` je náhodná zátěž proti simulátoru (`tg_engine/sim.py`: známý chod, amplituda,
  chyba úderu, šum, dlouhé doznívání, vynechávky, klepnutí).
- `tests/quick_check.py` je rychlá tabulka.

## Kalibrace
- **Amplituda:** `ampCalOffset` (±40°) srovná jádro s referenčním přístrojem. Dělá se jednou pro konkrétní stojánek.
- **Chod:** proti krystalu zvukovky lze ověřit křemenkou.
