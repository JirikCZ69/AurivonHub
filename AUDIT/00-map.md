# Mapování Projektu Aurivon Hub
**Datum mapování:** 20. října 2026  
**Větev:** `audit/aurivon-hub-polish`  
**Architektura:** Next.js 16.4.0 (App Router, Turbopack) + React 19.3.0 + Tailwind CSS v4 + Prisma ORM 6.19.3 + SQLite

---

## 1. Technologický Stack
- **Framework:** Next.js 16.4.0 (App Router, Turbopack, Instrumentation hook)
- **UI & Runtime:** React 19.3.0, React DOM 19.3.0, Lucide React 1.52.0
- **Stylování:** Tailwind CSS v4 (`@tailwindcss/turbopack`, CSS variables token palette), clsx, tailwind-merge
- **Databáze:** SQLite (`prisma/dev.db`, WAL režim), Prisma ORM 6.19.3
- **Validace:** Zod 4.6.5 (`src/lib/zodSchemas.ts`)
- **Jazyk:** TypeScript 5.x, ESLint 9 (flat config)
- **Ekosystémové vazby:** Python Horology ASMR Video Pipeline (`C:\Aurivon\pipeline`), PC Agent & Hub Bridge (port 8301, `C:\PC agent`)

---

## 2. Adresářová Struktura
```text
C:\Aurivon\Aurivon Hub/
├── prisma/
│   ├── dev.db              # Hlavní SQLite databáze (zakázky, díly, inventář, market data)
│   └── schema.prisma       # Prisma modely a vztahy
├── public/
│   ├── manifest.json       # PWA manifest
│   ├── uploads/            # Nahrávané fotografie hodinek podle zakázek (/uploads/orders/[id]/...)
│   └── *.svg               # Systémové ikony
├── src/
│   ├── app/                # Next.js App Router (stránky a API)
│   │   ├── (dashboard)/    # Chráněná ateliérová sekce (DashboardShell layout)
│   │   │   ├── dashboard/  # Hlavní přehled (KPI, statistiky marží, nedávné zakázky)
│   │   │   ├── orders/     # Seznam zakázek s rychlou změnou stavu
│   │   │   │   ├── new/    # Vytvoření nové zakázky s auditními přepínači
│   │   │   │   └── [id]/   # Detail zakázky (Workbench, Finance & Web pro Flip, Timegrapher)
│   │   │   ├── inventory/  # Skladové hospodářství dílů (kusy, nákupní ceny, alerty)
│   │   │   ├── drop/       # Rychlý mobilní upload fotek a videí do střižny
│   │   │   ├── media/      # Instagram Reels, Carousels & plánovač publikace
│   │   │   ├── market/     # Tržní analytika (Chrono24, eBay, cenové trendy)
│   │   │   └── analytics/  # Finanční statistiky a marže
│   │   ├── track/[token]/  # Veřejný klientský portál pro sledování stavu opravy
│   │   ├── api/            # 28 REST API endpointů
│   │   ├── globals.css     # Globální tokeny, Swiss dark/light variables, bezel rails
│   │   ├── layout.tsx      # Root HTML layout, téma, PWA shield, viewport meta
│   │   └── page.tsx        # Vstupní autentizační brána
│   ├── components/         # Znovupoužitelné komponenty
│   │   ├── ui/             # Card, Badge, Input (primitiva)
│   │   ├── DashboardShell  # Vnější rámec s postranními bezely
│   │   ├── Sidebar         # Boční navigace s ikonami
│   │   ├── TopNav          # Horní lišta s vyhledáváním a statusem Python agenta
│   │   ├── PhotoGallery    # Plnoobrazovková fotogalerie s makro zoomem (createPortal)
│   │   ├── AIListingGenerator # AI tvorba inzerátů pro Chrono24/eBay
│   │   ├── GrowthCommandBar # Rychlé akce a klávesové zkratky
│   │   ├── ThemeToggle     # Přepínač Dark / Light Swiss Atelier tématu
│   │   ├── OrientationGuard # Ochrana orientace displeje
│   │   └── IOSPwaShield    # Zabezpečení proti nechtěným iOS gestům
│   ├── lib/                # Pomocné knihovny a servisní vrstva
│   │   ├── prisma.ts       # Singleton Prisma klienta
│   │   ├── zodSchemas.ts   # Validační schémata pro vstupy
│   │   ├── llm.ts          # Integrace lokální LLM / Claude / OpenAI pro popisy
│   │   ├── orderEvents.ts  # Event-driven záznamník událostí zakázky
│   │   ├── eshopSync.ts    # Synchronizace exportů do e-shopu
│   │   ├── omnichannelDelist.ts # Automatické stažení z prodeje po nákupu
│   │   ├── startupSweeper.ts    # Pravidelná kontrola konzistence stavů při startu
│   │   └── marginGuardian.ts    # Výpočet a ochrana minimální marže
│   └── instrumentation.ts  # Next.js server startup hook
├── eslint.config.mjs       # ESLint 9 konfigurace
├── next.config.ts          # Next.js konfigurace (headers, server actions)
├── package.json            # Závislosti a skripty
└── tsconfig.json           # TypeScript konfigurace
```

---

## 3. Přehled Stránek a Rout (Pages)
| Trasa | Soubor | Účel |
|---|---|---|
| `/` | `src/app/page.tsx` | Vstupní brána do Hubu (autorizační kód) |
| `/dashboard` | `src/app/(dashboard)/dashboard/page.tsx` | Hlavní KPI, servisní zisk, rychlá změna stavů |
| `/orders` | `src/app/(dashboard)/orders/page.tsx` | Přehledová tabulka zakázek s filtry a inline stavem |
| `/orders/new` | `src/app/(dashboard)/orders/new/page.tsx` | Vytvoření zakázky, vstupní audit stavu, zákazník |
| `/orders/[id]` | `src/app/(dashboard)/orders/[id]/page.tsx` | Karta hodinek: Workbench (audit, díly, timegrapher), Finance/E-shop, fotogalerie |
| `/inventory` | `src/app/(dashboard)/inventory/page.tsx` | Evidence skladových dílů, nákupní/prodejní ceny, limit zásob |
| `/drop` | `src/app/(dashboard)/drop/page.tsx` | Ingest fotek/videí z iPhonu do střižny a galerie |
| `/media` | `src/app/(dashboard)/media/page.tsx` | Generování a správa IG Reels, postů, plánovač |
| `/market` | `src/app/(dashboard)/market/page.tsx` | Tržní indexy, cenové trendy z Chrono24/eBay |
| `/analytics` | `src/app/(dashboard)/analytics/page.tsx` | Detailní rozpad ziskovosti a marží ateliéru |
| `/track/[token]` | `src/app/track/[token]/page.tsx` | Klientský náhled zakázky bez nutnosti přihlášení |

---

## 4. Přehled REST API Endpointů
- **Zakázky (`/api/orders`):**
  - `GET /api/orders` — výpis zakázek včetně zákazníků a fotek
  - `POST /api/orders` — vytvoření zakázky
  - `GET /api/orders/[id]` — detail zakázky
  - `PUT /api/orders/[id]` — aktualizace stavu, auditu, dílů, timegrapheru
  - `DELETE /api/orders/[id]` — trvalé smazání zakázky
  - `POST /api/orders/[id]/ai-listing` — generování inzerátů přes AI
  - `GET /api/orders/[id]/export-fakta` — export dat pro certifikát
  - `GET /api/orders/[id]/photos`, `POST /api/orders/[id]/photos` — správa fotografií
  - `GET /api/orders/[id]/protocol` — generování PDF servisního protokolu
- **Sklad & Díly (`/api/parts`, `/api/inventory`):**
  - `GET /api/parts`, `POST /api/parts`, `PUT /api/parts/[id]`, `DELETE /api/parts/[id]`
  - `POST /api/inventory/assign` — přiřazení dílu do zakázky
- **Media & Ingest (`/api/media`, `/api/drop`, `/api/social`):**
  - `POST /api/drop/upload` — ukládání fotografií a videí
  - `GET /api/media/video` — streamování video proxy souborů
  - `POST /api/media/render`, `POST /api/media/rehook` — triggery video střižny
  - `GET /api/social/assets`, `POST /api/social/publish`, `POST /api/social/refine`
  - `POST /api/social/kill-switch` — nouzové zastavení publikací
- **Trh & Analytika (`/api/market`, `/api/stats`):**
  - `GET /api/market`, `GET /api/market/alerts`, `GET /api/stats`
- **Systém & Agenti (`/api/agent`, `/api/system`, `/api/track`):**
  - `GET /api/agent/status`, `POST /api/agent/timegrapher`
  - `GET /api/track/[token]` — veřejné klientské API
  - `POST /api/system/recovery`, `POST /api/system/token-refresh`

---

## 5. Tok Dat (Data Flow)
1. **Příjem hodinek:** `/orders/new` -> `POST /api/orders` -> Prisma vytvoří záznam `Zakaznik`, `Zakazka` s unikátním `trackingToken`.
2. **Fotodokumentace:** iPhone `/drop` -> `POST /api/drop/upload` -> soubory v `public/uploads/orders/[id]/` -> záznamy v tabulce `Fotka`.
3. **Servis na ponku:** `/orders/[id]` Workbench -> ukládání naměřených hodnot `Timegrapher` -> přiřazení dílů `POST /api/inventory/assign` (odečtení ze skladu `Dil.skladem - mnozstvi`).
4. **Změna stavu:** Inline select v `/orders` nebo `/dashboard` -> `PUT /api/orders/[id]` -> spuštění `OrderEvent` událostí.
5. **Obsah pro sociální sítě & prodej:** Python pipeline analyzuje videa -> marketingové návrhy v `/media` -> schválení uživatelem -> publikace na Instagram nebo export pro e-shop.
