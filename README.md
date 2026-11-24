# Aurivon Hub

Správa hodinářského ateliéru Aurivon: zakázky, sklad, nabídky, sledování pro zákazníky, prodej a Instagram.

## Co kde najdete
| Kde | Co |
|---|---|
| `src/app/(dashboard)` | obrazovky po přihlášení |
| `src/app/track/[token]` | veřejné sledování zakázky pro zákazníka |
| `src/app/api` | rozhraní (API) |
| `src/lib` | pravidla: peníze, stavy, sklad, nabídky, eBay, Instagram, web |
| `src/proxy.ts` | brána: bez přihlášení se dál nedostane nic kromě veřejných adres |
| `prisma/schema.prisma` | databáze (SQLite) |
| `tests` | automatické testy (vlastní dočasná databáze) |
| `docs/KONTRAKT_HUB_WEB.md` | co si předává Hub a veřejný web |
| `HANDOFF.md` | podrobnější popis fungování a provozu |

## Provoz
Živý Hub běží jako naplánovaná úloha Windows „Aurivon Hub“ (port 3000, log `logs/hub.log`).

| Příkaz | K čemu |
|---|---|
| `npm ci` | instalace přesně podle zámku verzí |
| `npm run build` | sestavení (u živého Hubu jen při zastavené úloze) |
| `npm run lint` | kontrola kódu |
| `npm test` | testy |
| `npx prisma db push` | změna databáze; nejdřív záloha a zkouška na kopii, nikdy `--accept-data-loss` |

Názvy nastavení jsou v `.env.example`.

## Pravidla, která se nesmí porušit
- Zakázka se musí uložit i bez internetu, AI, Bridge, webu nebo střihu videa.
- `timestampFormat: 'unixepoch-ms'` v Prisma adaptéru musí zůstat, jinak se rozbije porovnávání dat a plánovač.
- Tlačítka Kill-Switch, WhatsApp a Chrono24 se nevracejí.
