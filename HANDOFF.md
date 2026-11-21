# AURIVON HUB — KOMPLETNÍ ARCHITEKTURA, DOKUMENTACE A HANDOFF

> **Umístění:** `C:\Aurivon\Aurivon Hub\HANDOFF.md`  
> **Stav sestavení:** 100% Produkční build (`npm run build` bez chyb, 37/37 rout zkompilováno)  
> **Verze ekosystému:** Next.js 16.4.3 (Turbopack, App Router), React 19.3.0, Prisma 6.19.3, Tailwind CSS v4, SQLite WAL, Python 3.11, OpenCV 4.10, FFmpeg 8.0 (NVENC), Google Gemini API (`gemini-flash-lite-latest`).

---

## 1. ZÁKLADNÍ ÚČEL A FILOZOFIE HUBŮ

**Aurivon Hub** je centrální řídicí webová aplikace ateliéru mechanických hodinek **Aurivon Atelier** v Praze.

### Filozofie „Zero-Friction Horology“:
1. **Dílna na 1. místě (Workshop-First Isolation):**
   Hodinář u ponku nesmí být nikdy zdržován pomalým internetem, chybami sociálních sítí nebo renderováním videa. Databáze ateliéru a lokální operace (`/orders`, `/studio`, `/inventory`) fungují offline a jsou striktně oddělené od externích API.
2. **Plná automatizace práce na PC:**
   Hodinář se věnuje pouze hodinkám pod mikroskopem. Hub automaticky synchronizuje záběry z ponku, stříhá vertikální 9:16 Instagram Reels s detekcí TOP 5 Super Hooků, generuje luxusní české texty přes Gemini AI a při prodeji hodinek provádí atomický zápis do e-shopu `AurivonWeb` i delist z eBay a Chrono24.
3. **Přednost autonomie před dialogy:**
   Uživatel Hubu požaduje přímou exekuci bez zdržujících potvrzovacích dotazů a povolovacích hlášek.
4. **Explicitní vyřazení nepotřebných funkcí (na přímý příkaz):**
   - **Nouzový Kill-Switch** byl kompletně odstraněn z UI i API jako zbytečný prvek.
   - **WhatsApp notifikace** byly odstraněny z detailu zakázky; komunikace běží přes klientský tracking portál `/track/[token]`, telefon a email.

---

## 2. STRUKTURA A PŘEHLED STRÁNEK (APP ROUTER)

Aplikace běží na portu `3000` (`http://localhost:3000` i přes LAN / Tailscale `http://0.0.0.0:3000`):

```text
src/app/
├── (dashboard)/
│   ├── dashboard/page.tsx     # Hlavní přehled ateliéru (aktivní zakázky, tržby, KPI)
│   ├── orders/
│   │   ├── page.tsx           # Přehled všech zakázek s filtry a vyhledáváním
│   │   ├── new/page.tsx       # Rychlý příjem nových hodinek do servisu
│   │   └── [id]/page.tsx      # Detail zakázky: specifikace, checklisty, díly, fotky, AI texty
│   ├── studio/page.tsx        # Živý řídicí pult ponku (nahrávání, fáze, pedál)
│   ├── media/page.tsx         # Video střižna: generování Reels, návrhy titulků, IG publikace
│   ├── market/page.tsx        # Cenový radar a arbitráž (Chrono24, eBay, cenové grafy)
│   ├── inventory/page.tsx     # Sklad náhradních dílů a dárcovských kalibrů
│   ├── analytics/page.tsx     # Analytika výkonu ateliéru a sociálních sítí
│   └── drop/page.tsx          # Rychlý drop fotek a videí z mobilu přes Wi-Fi
├── track/[token]/page.tsx     # Veřejný klientský portál pro sledování stavu opravy
└── page.tsx                   # Hlavní rozcestník / redirect na /dashboard
```

### Speciální úpravy pro mobilní použití:
- **iPhone 13 Landscape mód (2532 x 1170 px):** Optimalizováno pro telefon uchycený vedle mikroskopu na ponku.
- **Odstranění kolizí:** Vyhledávací pole a filtry v `media/page.tsx` upraveny na `flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-2.5`, aby na mobilních displejích nepřekrývaly nadpisy.
- **Stabilita routingu:** U všech odkazů v navigaci (`Sidebar.tsx`, `page.tsx`) nastaveno `prefetch={false}`, což zabraňuje přetížení SQLite a nekonečným reload smyčkám na Safari / iOS.

---

## 3. PŘEHLED API ENDPOINTŮ

Všechny routy jsou zkompilovány v App Routeru pod `src/app/api/`:

| Endpoint | Metoda | Popis |
| :--- | :--- | :--- |
| `/api/ai/analyze-watch` | POST | Multimodální analýza stavu hodinek z fotografií přes Google Gemini. |
| `/api/orders` | GET, POST | Seznam zakázek a vytvoření nové zakázky. |
| `/api/orders/[id]` | GET, PUT, DELETE | Detail zakázky, posun stavu ve stavovém automatu (FSM). |
| `/api/orders/[id]/ai-listing` | POST | Generování prodejního textu a technického popisu přes Gemini AI. |
| `/api/orders/[id]/protocol` | GET, POST | Generování a tisk servisního protokolu s Timegrapher hodnotami. |
| `/api/orders/[id]/photos` | GET, POST | Správa fotografií před, během a po servisu. |
| `/api/orders/[id]/export-fakta`| GET | Export technických faktů o zakázce pro copywritery. |
| `/api/media/render` | POST | Spuštění renderu videa přes Python pipeline (`video_cutter.py`). |
| `/api/media/rehook` | POST | Bleskový re-render alternativního hooku (<0.05s) bez rekompilace celého videa. |
| `/api/media/events` | GET | Server-Sent Events (SSE) live kanál pro realtime zobrazení postupu střihu. |
| `/api/media/studio` | POST | Příjem stavů a fází z nahrávacího studia ponku. |
| `/api/social/assets` | GET, POST | Správa vygenerovaných marketingových aktiv (videa, carousely). |
| `/api/social/publish` | POST | Publikace Reels na Instagram přes Meta Graph API v19.0+. |
| `/api/social/refine` | POST | Interaktivní úprava a zkracování textů přes Gemini Flash. |
| `/api/eshop/sync` | POST | Atomická synchronizace do e-shopu `AurivonWeb` (Write-Sync-Rename). |
| `/api/inventory/assign` | POST | Přiřazení náhradního dílu ze skladu ke konkrétní zakázce. |
| `/api/market` & `/alerts` | GET, POST | Sledování tržních cen vintage modelů a cenové alerty. |
| `/api/track/[token]` | GET | Klientský náhled na zakázku bez nutnosti přihlášení. |
| `/api/agent/status` | GET | Healthcheck spojení s Python PC Agentem (port 8301). |

---

## 4. DATABÁZOVÉ SCHEMA (PRISMA & SQLITE WAL)

Databáze je uložena v `C:\Aurivon\Aurivon Hub\prisma\dev.db` v režimu **Write-Ahead Logging (WAL)**:

```prisma
model Zakazka {
  id               Int            @id @default(autoincrement())
  zakaznik_id      Int
  zakaznik         Zakaznik       @relation(fields: [zakaznik_id], references: [id])
  typ_zakazky      String         @default("Oprava") // Oprava | Restaurování | Prodej / Flip
  znacka           String         // např. "Prim", "Omega", "Rolex"
  model            String?        // např. "Sport II", "Seamaster 300"
  stav             String         // Příjem | Diagnostika | Čeká na díly | Servis | Seřizování | Hotovo | Na prodej/Flip | Prodáno
  diagnostika      String?
  cena_odhad       Float?
  prijato_kdy      DateTime       @default(now())
  deadline         DateTime?
  dokonceno_kdy    DateTime?

  // Technické parametry
  kalibr           String?        // např. "Prim kal. 68.3", "Omega 565"
  material_pouzdra String?        // steel | gold | two-tone | titanium
  chybejici_dily   String?

  // Vstupní audit (poškození při příjmu)
  audit_vlasecnice Boolean        @default(false)
  audit_vrypy      Boolean        @default(false)
  audit_cifernik   Boolean        @default(false)
  audit_sklo       Boolean        @default(false)
  audit_lumi       Boolean        @default(false)
  audit_jine       String?

  // Příslušenství
  prisl_tah        Boolean        @default(false)
  prisl_kuze       Boolean        @default(false)
  prisl_pryz       Boolean        @default(false)
  prisl_spona      Boolean        @default(false)
  prisl_box        Boolean        @default(false)

  // Vazby
  fotky            Fotka[]
  dily             ZakazkaDil[]
  marketingAssets  MarketingAsset[]
  udalosti         OrderEvent[]
}

model MarketingAsset {
  id             Int       @id @default(autoincrement())
  zakazkaId      Int
  zakazka        Zakazka   @relation(fields: [zakazkaId], references: [id])
  type           String    // "REEL_9X16" | "CAROUSEL_4X5"
  videoPath      String?
  thumbnailPath  String?
  status         String    // "DRAFT" | "READY_FOR_APPROVAL" | "PUBLISHED"
  hookIndex      Int       @default(0)
  caption        String?
  instagramPostId String?
  publishedAt    DateTime?
  createdAt      DateTime  @default(now())
}
```

---

## 5. HOROLOGY AI ENGINE (GOOGLE GEMINI FLASH LITE)

V souboru [`src/lib/llm.ts`](file:///C:/Aurivon/Aurivon%20Hub/src/lib/llm.ts) byl starý pomalý lokální model nahrazen za **Google Gemini API**:

### Klíčové vlastnosti:
1. **Ultra-rychlá odezva:** Generování textu trvá 1.2–2.5 s (proti 60–90 s u lokálního 7B modelu).
2. **Nulová zátěž VRAM:** Grafická karta NVIDIA má 100% VRAM volnou pro NVENC hardwarové kódování 4K videa.
3. **Pravidla stylu (`styl.md`):** Gemini striktně dodržuje terminologii švýcarské vysoké hodinařiny (*setrvačka, kotva, vlásková křivka, perovník, Incabloc, ženevské pruhy*).
4. **Čištění výstupu (`cleanModelOutput`):** Automaticky odstraňuje případné tagy `<think>...</think>` i markdown bloky ````json ... ````.

---

## 6. PROPOJENÍ S PYTHON VIDEO PIPELINE

Hub komunikuje s Python cinema enginem v `C:\Aurivon\pipeline\`:

```mermaid
sequenceDiagram
    autonumber
    participant U as Hodinář (Hub UI)
    participant API as /api/media/render
    participant Py as video_cutter.py
    participant Cam as cv/virtual_camera.py
    participant SSE as /api/media/events
    participant Bar as GrowthCommandBar.tsx

    U->>API: Kliknutí na "Vygenerovat Reel (9:16)"
    API->>Py: Spuštění subprocesu s parametry (--video, --material, --target 60)
    Py->>Cam: Hough circle lock na kalibr (R in [110, 165])
    Py->>Py: Detekce TOP 5 Super Hooků & Speed ramping (2000% hyperlapse / 50% slow-mo)
    Py->>Py: ASMR mastering zvuku (-16.0 LUFS, click boost 3.4 kHz)
    Py->>Py: Kompilace přes NVIDIA NVENC (14 Mbps VBR)
    Py-->>SSE: Vysílání postupu renderu (progress: 100%)
    SSE-->>Bar: Aktualizace UI -> Zobrazení přehrávače & 5 hooků
```

### Výsledek referenčního renderu (Golden Sample):
- **Soubor:** `C:\Aurivon\Workspace\0014_prim-hulk\renders\reel_hook_0_master_9x16.mp4`
- **Počet střihů:** 35 střihů (cíl: 30–38)
- **Délka:** 75.77 sekund
- **Vystředění kalibru:** **100% snímků** v toleranci $\pm 8\%$ mrtvého pásma (target $\ge 95\%$)
- **Bitrate:** 14.2 Mbps
- **Kontaktní list:** `contact_sheet_reel_0.png` (mřížka 6x6 s metadaty každého střihu)

---

## 7. GROWTH & APPROVALS COMMAND BAR

Komponenta [`src/components/GrowthCommandBar.tsx`](file:///C:/Aurivon/Aurivon%20Hub/src/components/GrowthCommandBar.tsx) slouží k 1-klikovému schválení marketingu:
- **9:16 video přehrávač** s okamžitým náhledem.
- **Top 5 Hook selector:** Přepínání alternativních hooků bez zdlouhavého čekání (využívá `/api/media/rehook`, který provede re-render do 0.05 s z cache).
- **Akční tlačítka:**
  1. *Publikovat na Instagram* (odešle přes Meta Graph API v19.0+)
  2. *Stáhnout MP4 pro manuální publikaci*
  3. *Regenerovat texty přes Gemini*
- **Odstraněno:** Tlačítko Kill-Switch bylo kompletně odstraněno dle instrukce uživatele.

---

## 8. SPUŠTĚNÍ A PROVOZ

### Příkazy:
```powershell
# 1. Přejít do složky Hubu
cd "C:\Aurivon\Aurivon Hub"

# 2. Sestavení produkčního buildu
npm run build

# 3. Spuštění serveru pro ateliér (dostupný z PC i mobilu na ponku)
npx next start -H 0.0.0.0 -p 3000

# 4. Spuštění Python PC Agenta (v novém okně)
cd "C:\PC agent"
python hub_bridge.py
```

### Konfigurační proměnné prostředí (`.env` a `.env.local`):
- `DATABASE_URL` — cesta k SQLite databázi (`file:./dev.db`)
- `GEMINI_API_KEY` — API klíč pro Google Gemini Flash Lite
- `GEMINI_MODEL` — model (`gemini-flash-lite-latest`)
- `NEXT_PUBLIC_BASE_URL` — `http://localhost:3000`
- `PC_AGENT_BRIDGE_URL` — `http://127.0.0.1:8301`
- `STATIC_SITE_INVENTORY_PATH` — cesta k `AurivonWeb/assets/data/inventory.json`
- `EBAY_*` — API klíče pro eBay Developer portál

---

## 9. AKTUÁLNÍ TODO & DALŠÍ KROKY

1. **Hardware Ingest:** Zapojení fyzického USB pedálu u ponku a ověření zápisu časů do `pedal_logger.py`.
2. **Timegrapher Live:** Připojení audio kabelu z vibrografu pro automatické načítání přesnosti (+/- s/den) a amplitudy do protokolu zakázky.
3. **Instagram Token:** Zadání ostrého dlouhodobého Meta Graph API tokenu do nastavení v Hubu pro ostrý upload 1-klikem.
4. **4:5 Carousel Generator:** Doladění generování 5-slidového příspěvku pro interní flipy hodinek.
