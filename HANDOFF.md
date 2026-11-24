# Aurivon Hub: předání

Stav k 24. 11. 2026. Základ je v `README.md`, rozhraní s webem v `docs/KONTRAKT_HUB_WEB.md`.

## Technika
Next.js 16.4.6 (App Router, `src/proxy.ts`), React 19, Tailwind 4, Prisma 7 s better-sqlite3, SQLite WAL, Zod, sharp, Vitest. AI je Gemini přes `src/lib/llm.ts` (záloha Ollama). Střih videa je Python v `C:\Aurivon\pipeline`, most na nástroje PC je na portu 8301.

## Obrazovky
| Adresa | Obsah |
|---|---|
| `/dashboard` | čísla za 30 dní, Instagram, poslední zakázky |
| `/orders`, `/orders/new`, `/orders/[id]` | zakázky, příjem, detail (dílna a finance) |
| `/inventory` | díly: naskladnění, vydání do zakázky |
| `/studio` | záznam práce a značky fází |
| `/media` | reely a posty: návrhy, plán, publikováno |
| `/market` | Profit AI: ranní přehled, trh, výsledky |
| `/drop` | nahrání fotek a videí z telefonu |
| `/settings` | AI, Instagram, eBay, heslo |
| `/track/[token]` | veřejné sledování |

## Kde jsou pravidla
| Téma | Soubor v `src/lib` |
|---|---|
| peníze, zisk, zaokrouhlení | `orderFinance.ts` |
| stavy zakázek | `orderStates.ts` |
| samočinný posun fází (jen dopředu, nikdy do Hotovo a prodeje) | `autoAdvance.ts` |
| nabídky a podpis rozhodnutí | `offers.ts` |
| texty pro zákazníky | `customerTexts.ts` |
| servisní záznam a tisk A4 | `protocol.ts`, `protocolPrint.ts` |
| web | `eshopSync.ts` |
| eBay, Aukro | `ebay.ts`, `aukro.ts` |
| Instagram a plán | `instagram.ts`, plánovač spouští `instrumentation.ts` |
| přihlášení | `auth.ts` |

## Návyky v kódu
- Dialog vždy přes `components/ui/useDialog.ts` (fokus, Esc, Tab, návrat fokusu).
- Stav zakázky v seznamu je `StatusMenu`; jeho odznak je jediný styl stavů.
- Barvy a tvary jsou v `globals.css`; tvary hranaté.
- Varianta `short:` je telefon na šířku, `rail:` menu jen s ikonami.
- Dotykový telefon na výšku uvidí výzvu k otočení. Zoom je v Hubu vypnutý záměrně, jinak iPhone při psaní přibližuje stránku; stránka `/track` zoom dovoluje.

## Nasazení
1. Ověřit, že nic nerenderuje a v příštích 30 minutách nejde příspěvek.
2. Záloha databáze online zálohou SQLite, fotek, webu a `.next`.
3. Zastavit úlohu „Aurivon Hub“ a její procesy (podle PID a příkazového řádku), ověřit volný port 3000.
4. `git merge --ff-only`, `npm ci`, případně `npx prisma db push` (nejdřív na kopii), `npm run build`.
5. Spustit úlohu a jen čtením ověřit přihlášení, zakázky, sledování a web.

## Známé věci
- `npm audit`: 3 vysoké nálezy jsou v nástroji Prisma CLI, který v provozu neběží.
- Příspěvek, jehož čas propadl při vypnutém Hubu, odejde hned po startu.
- Katalog se neřídí přepínačem `eshop_publikovano` (všude je „ne“).
- Učení střihu potřebuje 8 reelů se statistikou za 3 dny.
