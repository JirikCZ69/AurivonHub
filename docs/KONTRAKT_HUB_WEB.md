# Kontrakt Hub a veřejný web

Hub je jediný zdroj dat. Web (`C:\Aurivon\AurivonWeb`) je statický, nemá sestavovací krok a data Hubu jen čte.

## Co Hub zapisuje
Kód: `src/lib/eshopSync.ts`. Kořen webu určuje `STATIC_SITE_INVENTORY_PATH`, jinak `C:\Aurivon\AurivonWeb`. Zápis je atomický (dočasný soubor a přejmenování). Běží po uložení zakázky nebo fotky a jednou za hodinu.

| Soubor | Obsah |
|---|---|
| `assets/data/inventory.json`, `assets/js/inventory.js` | katalog hodinek |
| `assets/img/watches/watch_<id>.jpg` | fotky bez EXIF (bez polohy), nejvýš 2400 px |
| `assets/img/watches/*.jpg.src` | značka verze originálu, aby se fotka nevyráběla znovu |
| `assets/data/tracking.json`, `assets/data/tracking_data.js`, `assets/js/tracking_data.js` | Hub je při každé synchronizaci smaže; osobní údaje a tokeny na web nesmí |

## Položka katalogu
`id, brand, brandLabel, name, year, price, currency, condition, status, badge, image, images, desc_en, desc_cs, specs`

- `price` je text („12 500“ nebo „Na dotaz“).
- `badge: new` platí 7 dní od zveřejnění.
- Texty jsou opravené AI (`customerTexts`), originály v databázi zůstávají.
- Web vkládá hodnoty jen jako text, ne jako HTML.

## Sledování zakázky
- `https://track.aurivon.cz/track/<token>` obsluhuje Hub. `track.html` na webu jen přesměruje na tuto adresu.
- `GET /api/track/<token>` vrací stav, fotky a nabídku. Z osobních údajů jen křestní jméno pro pozdrav.
- `POST /api/track/<token>/offer` přijme rozhodnutí zákazníka. Vyžaduje stejný původ stránky, podepsaný token a správnou verzi nabídky; opakovaně nejde.

## Přepis adres
`next.config.ts` předává `/assets/*` a `/track.html` webu na portu 8085. Když web neběží, Hub funguje dál, chybí jen tyto soubory.

## Při změně webu
Soubory `.js` a `.css` se v Cloudflare drží 4 hodiny. Při změně zvyšte `?v=` v HTML.
