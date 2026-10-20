# 🏛️ Aurivon Autonomous Atelier — Master PRD & Technical Architecture
**Verze:** 2.0 (Crucible 10/10 Verified)  
**Vlastník:** Jiří Podolský (Lead Watchmaker & Owner)  
**Systémoví Architekti:** AI Video & Computer Vision Lead, State Machine Architect, Adversarial Reliability Critic  
**Cílová Workstation:** Fujitsu Workstation (Intel Xeon E3-1505M v6, NVIDIA Quadro M2200 4GB GDDR5, 32 GB RAM, Windows 11)  
**Datum revize:** Říjen 2026  

---

## 📑 Obsah
1. [Vize a Filozofie "Zero-Friction Horology"](#1-vize-a-filozofie-zero-friction-horology)
2. [Hardwarová Architektura a Ergonomie Ponku](#2-hardwarová-architektura-a-ergonomie-ponku)
3. [AI Video Pipeline & Computer Vision Engine](#3-ai-video-pipeline--computer-vision-engine)
4. [Dvouvrstvý Asynchronní Stavový Automat (Dual FSM)](#4-dvouvrstvý-asynchronní-stavový-automat-dual-fsm)
5. [Marketingová Automatizace & 1-Klikové Schvalovací Rozhraní](#5-marketingová-automatizace--1-klikové-schvalovací-rozhraní)
6. [Meta Graph API v19.0+ & Distribuční Ekosystém](#6-meta-graph-api-v190--distribuční-ekosystém)
7. [Aktivní Učící se Smyčka (Closed Feedback Loop)](#7-aktivní-učící-se-smyčka-closed-feedback-loop)
8. [Databázové Schéma, Bezpečnost a Spolehlivost SQLite](#8-databázové-schéma-bezpečnost-a-spolehlivost-sqlite)
9. [Dekompozice Úloh pro Plane (Project Roadmap & Epics)](#9-dekompozice-úloh-pro-plane-project-roadmap--epics)

---

## 1. Vize a Filozofie "Zero-Friction Horology"

### 1.1 Základní Postulát
Hodinář Jiří má v ruce pinzetu č. 5, v oku mikroskopickou lupu a pracuje s jemnou mechanikou o tolerancích v tisícinách milimetru. **U počítače nesmí trávit ani minutu navíc.** Žádné ruční stříhání videí, žádné kopírování textů, žádné vymýšlení hashtagů na mobilu, žádné ruční opisování vibrografu.

### 1.2 Uživatelský Prožitek
1. **Založení zakázky:** Jiří zadá novou zakázku v Aurivon Hubu (zákazník, značka, model, kalibr).
2. **Práce v dílně:** Během servisu sešlápne USB nožní pedál při zajímavé operaci a po dokončení fáze pouze v Hubu přepne stav (např. *Servis* -> *Seřizování* -> *Hotovo* / *Na prodej*).
3. **Autonomie na pozadí:** Systém sám stříhá luxusní 9:16 Reels s 2sekundovým Super Hookem na začátku a ASMR zvukem, generuje certifikáty z Timegrapheru, chystá listingy na eBay/Chrono24 a synchronizuje e-shop.
4. **1-kliková kontrola:** Jiří zvedne oči od ponku, vidí hotové video a jedním klikem dá `[ 🚀 Publikovat ]`.

---

## 2. Hardwarová Architektura a Ergonomie Ponku

### 2.1 Profil Workstation & Izolace Zdrojů (Resource Isolation Contract)
- **CPU:** Intel Xeon E3-1505M v6 (4 jádra / 8 vláken, 45W TDP).
- **GPU:** NVIDIA Quadro M2200 (4 GB GDDR5, Maxwell GM206, 1024 CUDA jader, 1x NVENC encoder).
- **iGPU:** Intel HD Graphics P630 (dedikovaný QuickSync engine).
- **RAM:** 32 GB DDR4 (cca 24 GB volno).

#### Pravidlo CPU Core Affinity a Priorit procesů:
| Komponenta | Přiřazená Jádra CPU | Priorita Procesu | Hardwarový Akcelerátor |
| :--- | :--- | :--- | :--- |
| **Timegrapher DSP Engine** | Jádra 0 a 1 | `Realtime` / `High` | Žádný (stabilní 48kHz audio buffer, nulový jitter) |
| **Aurivon Hub (Next.js 16)** | Jádra 0 a 1 | `Normal` | Node.js V8 Engine |
| **AI Inference (YOLOv8n)** | Jádra 2 a 3 | `BelowNormal` | Quadro M2200 CUDA FP16 (Max 320 MB VRAM) |
| **Proxy Transkód (1080p)** | Jádra 2 a 3 | `BelowNormal` | Intel QuickSync (`h264_qsv`, 0 % zátěž Quadro) |
| **Finální NVENC Render** | Jádra 2 a 3 | `BelowNormal` | Quadro NVENC (`-threads 2`, max 450 MB VRAM) |

### 2.2 DIY Latching USB Pedál
- **Hardware:** Průmyslový nožní bistabilní spínač (latching) připojený k mikrokontroléru RP2040 / Arduino Pro Micro emulující USB HID.
- **Debounce:** Hardwarový RC filtr + softwarový hysterézní filtr s oknem 25 ms při vzorkování 1000 Hz.
- **Logika stavů:**
  - `HIGH (Sepnuto)`: Akce / montáž, mazání, usazování rubínů.
  - `LOW (Rozepnuto)`: Nuda / hledání dílů, odmašťování, čištění v ultrazvuku.
- **Akustická odezva:** Mikrotón ve sluchátku hodináře (vysoké pípnutí pro ON, hlubší pro OFF) – hodinář nemusí zvedat oči od lupy.

### 2.3 Opto-Akustický Sync Beacon Protocol (Přesnost ±16.6 ms)
Řešení eliminuje lidskou chybu a proměnlivý VFR framerate iPhonu:
1. Hodinář spustí nahrávání na iPhonu o 2–3 sekundy dříve.
2. Na monitoru PC běží fullscreen odpočet: `3, 2, 1, SYNC`.
3. V čase $T_0 = 0.000\text{ s}$ monitor vyšle **1-frame bílý záblesk (RGB 255, 255, 255)** a reproduktor přehraje **1000 Hz akustický Dirac impuls (délka 40 ms, -1 dBFS)**.
4. Python ingestor detekuje luminanční skok ve videu ($\Delta Y > 150$) a provede křížovou korelaci zvukové stopy s referenčním 1kHz impulsem.
5. Časový bod $00:00:00$ je zkalibrován s přesností na **1 frame (±16.6 ms při 60 fps)**.

---

## 3. AI Video Pipeline & Computer Vision Engine

### 3.1 Dvoustupňový Proxy Workflow (Garance 520 MB VRAM)
Zákaz načítání 4K video tenzorů do grafické paměti Quadro M2200 (prevence CUDA OOM):
1. **Krok 1 (QuickSync Ingestion):** Surové 4K video z iPhonu je převedeno do 1080p CFR 60fps proxy streamu pomocí integrované Intel HD P630 grafiky:
   ```bash
   ffmpeg -y -i input_iphone.mov -vsync cfr -r 60.0 -vf "scale=1920:1080" -c:v h264_qsv -b:v 12M -c:a copy intermediate_proxy_1080p.mp4
   ```
2. **Krok 2 (AI Inference na Proxy):**
   - Model: `yolov8n.onnx` v poloviční přesnosti FP16.
   - Vzorkování: **Frame-skipping na 4 FPS** (z 20minutového videa analyzováno pouze 4 800 snímků).
   - Využití paměti VRAM: **Max 320 MB** (volno 3.7 GB).
3. **Krok 3 (Interpolace):** Detekované středy bounding boxů jsou interpolovány na plných 60 FPS pomocí monotónní kubické spline interpolace (PCHIP – nulový Rungeův jev a překmit).
4. **Krok 4 (Metadata Edit Decision List - EDL):** Výstupem analýzy je lehký JSON/EDL soubor. Žádný mezirender se neukládá na disk!

### 3.2 Třídy Detekce Objektů (Aurivon Horology Vision v1)
- `watch_movement` (váha 1.0) – tělo mechanického strojku.
- `balance_wheel` (váha 0.95) – setrvačka s vláskem.
- `watch_case` (váha 0.90) – pouzdro hodinek.
- `dial_face` (váha 0.85) – ciferník a ručičky.
- `tweezer_tip` (váha 0.05) – pinzeta (detekována pro sémantickou aktivitu, ignorována pro střed kamery).

### 3.3 Kinematický Kalmanův Filtr s Odolností proti Světelným Reflexům
Odlesky od leštěné oceli 316L nebo safírového sklíčka nesmí rozhodit virtuální kameru:
1. **Model konstantního zrychlení (Constant Acceleration Model):**
   $$\mathbf{x}_k = [x_c, y_c, \dot{x}_c, \dot{y}_c, \ddot{x}_c, \ddot{y}_c]^T$$
2. **Mahalanobis Distance Gating ($d_M \le 3.0$):**
   Pokud detekce odskočí o více než 3 standardní odchylky od predikce (falešný odlesk na okraji stolu), je okamžitě zahozena.
3. **Luminance-Adaptive R-Covariance:**
   Pokud průměrný jas uvnitř detekovaného boxu překročí $Y > 235$ (přepal světla z lampy), šumová matice $\mathbf{R}_k$ se dynamicky vynásobí koeficientem $5.0$. Filtr ignoruje měření a drží setrvačný kurz.
4. **Nelineární Deadband (Mrtvé pásmo 25 px):**
   Pokud se strojek pohne o méně než 25 pixelů ve 4K, virtuální kamera stojí jako přibitá na stativu.

### 3.4 Rytmus, Speed Ramping a Bezierovy Přechody
- **Stav IDLE (Nuda):** Rychlost $2000\%$ (20× hyperlapse). Aplikuje se `tblend=all_mode=average` pro hedvábný pohyb bez stroboskopického blikání. Audio ztlumeno na $-\infty\text{ dB}$, podloženo tichým ateliérovým vzduchem na $-48\text{ LUFS}$.
- **Stav ACTION (Akce):** Rychlost $100\%$ nominální + **5% pozvolný Cinematic Push-in zoom**. Přidán Pre-roll -400 ms a Post-roll +300 ms.
- **Přechody:** Kubická Bezierova křivka (24 snímků / 400 ms) pro hladký náběh rychlosti bez trhání.
- **ASMR Akustický Mastering:**
  - High-pass filtr na 80 Hz (odstranění brumu klimatizace).
  - Transient Shaper: $+4.0\text{ dB}$ v pásmu 2.5–6.5 kHz (kovové cvaknutí pinzety, usazení kola).
  - Normalizace na $-14.0\text{ LUFS}$ / $-1.5\text{ dBTP}$.

### 3.5 The Super Hook Engine (První 2 sekundy videa)
- **Skórovací funkce okna ($\Psi$):** Posuvné 2sekundové okno (120 snímků) v akčních segmentech:
  $$\Psi(w) = 0.45 \cdot \Delta_{SSIM}(w) + 0.35 \cdot \Phi_{ASMR}(w) + 0.20 \cdot \Omega_{semantic}(w)$$
  - $\Delta_{SSIM}$: Vizuální delta (skok strukturální podobnosti – zaklapnutí dýnka lisem).
  - $\Phi_{ASMR}$: Špička akustické energie v pásmu 2–8 kHz.
  - $\Omega_{semantic}$: Bonus $+50\%$ při rozběhu kmitající setrvačky (2.5–4 Hz).
- **Střih:** Vítězné 2.0s okno je umístěno na index `00:00.000` s extra gain boostem $+3.5\text{ dB}$. V čase `00:02.000` proběhne 120ms whip-pan do začátku chronologické opravy.
- **TOP 5 Hook Cache:** Databáze ukládá 5 nejlepších kandidátů. Pokud hodinář zvolí "Alternativní hook", re-render zabere **pouze 30 sekund** bez opakování analýzy!

### 3.6 Color Grading (3D LUT) a Safe-Zone Watermark
- **3D LUT matice (`aurivon_steel_luxury_v2.cube`):**
  - Highlight knee roll-off nad 90 % IRE (zabraňuje digitálnímu přepalu leštěné oceli).
  - Neutralizace barevné teploty na 5600 K (švýcarský chladný kovový odstín).
  - Separace rubínového pásma 630–680 nm (rubíny v můstcích svítí sytou červení).
  - Zvýraznění modřených tepelných šroubků.
- **Branding:** Vektorový vodoznak Aurivon v bezpečné zóně ($x=60\text{ px}, y=1520\text{ px}$) s 80% opacity a 3px drop-shadow. Objevuje se až v čase `00:02.200` po odeznění hooku.

---

## 4. Dvouvrstvý Asynchronní Stavový Automat (Dual FSM)

### 4.1 Architektonický Princip: Nezávislost Dílny
Fyzický servis mechanických hodinek nesmí být nikdy zablokován chybou v marketingové vrstvě, výpadkem internetu nebo nedostatkem VRAM. Obě vrstvy jsou přísně oddělené:

```mermaid
graph TD
    subgraph Primární FSM: Fyzická Dílna (Zakazka.stav)
        P[1. Příjem] --> D[2. Diagnostika]
        D --> S[3. Servis]
        S --> R[4. Seřizování]
        R --> H[5. Hotovo - Zákazník]
        R --> F[6. Na prodej - Flip]
        F --> SO[7. Prodáno]
    end

    subgraph Sekundární FSM: Asynchronní Marketing (MarketingAsset.status)
        Q[QUEUED_FOR_RENDER] --> RN[RENDERING]
        RN --> RD[READY_FOR_APPROVAL]
        RN --> FR[FAILED_RENDER]
        FR --> Q
        RD --> PUB[PUBLISHING]
        RD --> SCH[SCHEDULED]
        RD --> REJ[REJECTED]
        PUB --> OK[PUBLISHED]
        PUB --> FA[FAILED_API]
        FA --> PUB
        OK --> RB[ROLLED_BACK]
    end

    S -.->|Spustí střih na pozadí| Q
    F -.->|Generuje Carousel a Listing| Q
    R -.->|Přenáší naměřená data| H
```

### 4.2 Primární Stavový Automat Dílny
1. **PŘÍJEM:** Automatické vytvoření složky `C:\Aurivon\Workspace\{id}_{slug}\footage\raw`, vygenerování `trackingToken`, uvítací WhatsApp zpráva klientovi.
2. **DIAGNOSTIKA:** Zápis vstupního auditu vad, položkový rozpočet náhradních dílů, interaktivní schválení klientem.
3. **SERVIS:** Sledování složky se surovou stopáží, automatické zařazení střihu Reelu do fronty.
4. **SEŘIZOVÁNÍ:** Napojení na Timegrapher přes REST endpoint `PUT /api/agent/timegrapher`, sběr naměřených hodnot v 6 polohách (DU, DD, CL, CR, CU, CD).
5. **HOTOVO (Klientská zakázka):** Automatický render oficiálního vektorového PDF certifikátu chodu ateliéru, WhatsApp notifikace se sledovacím linkem a PDF certifikátem.
6. **NA PRODEJ (Interní Flip):**
   - Okamžitá atomická synchronizace `inventory.js` i `inventory.json` na webu `AurivonWeb`.
   - AI vygenerování draftů inzerátů pro **eBay** a **Chrono24**.
   - Generování Instagram Carouselu (5–8 makrofotek) a prodejního Reelu.
7. **PRODÁNO:** Přepnutí položky na webu na `status: "sold"` (social proof), uzamčení marže a nákladů v analytice.

---

## 5. Marketingová Automatizace & 1-Klikové Schvalovací Rozhraní

### 5.1 "Growth & Approvals Command Bar" v Aurivon Hubu
Hodinář vidí v záhlaví detailu zakázky i v sekci `/media` interaktivní kartu:
```
+-----------------------------------------------------------------------------------------------------------------------+
| 📱 MARKETING APPROVAL READY (1-CLICK PUBLISH)                                                      [Předpokládaný dosah: 4.2k] |
+-----------------------------------------------------------------------------------------------------------------------+
| [📹 Video 9:16]  Typ: Instagram Reel (0:28s, 4K 60fps)                                                                |
| [ Náhledový   ]  Hook: "Inside the 1972 Seiko King Seiko 5626 Beat — 28,800 bph Restored"                            |
| [  Rámeček    ]  Audio: Authentic Atelier ASMR + Custom Sub-bass                                                     |
| [  s Play     ]  Hashtags: #kingseiko #vintageseiko #watchmaker #seikofam #horology #aurivon                          |
+-----------------------------------------------------------------------------------------------------------------------+
|  [ 🚀 PUBLIKOVAT IHNED ]    [ ⏱️ NAPLÁNOVAT (Dnes 19:45 - Peak Slot) ]    [ ✏️ Rychlá úprava textu ]    [ ✕ Zahodit ]    |
+-----------------------------------------------------------------------------------------------------------------------+
```

### 5.2 Real-Time Server-Sent Events (SSE) — Nulové F5
Střižna po dokončení renderu odešle webhook `POST /api/media/render-status`. Hub přes SSE spojení na `/api/media/events` okamžitě překreslí tlačítka na zelenou bez nutnosti obnovovat stránku v prohlížeči.

---

## 6. Meta Graph API v19.0+ & Distribuční Ekosystém

### 6.1 Reels & Carousel Upload Protokol
- **Reels Endpoint:** `POST https://graph.facebook.com/v19.0/{ig_user_id}/media` s `media_type=REELS`, zabezpečenou lokální/tunnel HTTPS URL, `share_to_feed=true`.
- **Polling kontejneru:** Kontrola `GET /{creation_id}?fields=status_code` po 3 sekundách (max 60 s).
- **Finální publikace:** `POST https://graph.facebook.com/v19.0/{ig_user_id}/media_publish?creation_id={creation_id}`.
- **Carousel Endpoint:** Generování dílčích kontejnerů pro 5–8 fotek s finálním sloučením do `media_type=CAROUSEL`.

### 6.2 Pre-Flight FFprobe Validátor (Nulové pády API)
Každý videosoubor je před odesláním do Meta Graph API prověřen:
- Přesné rozlišení 1080 × 1920 px (poměr stran 9:16).
- Snímková frekvence pevná CFR (30 nebo 60 fps).
- Audio kodek AAC stereo, 48 000 Hz, 128–192 kbps.
- Atom `moov` umístěn na začátku souboru (`-movflags +faststart`).

### 6.3 Anti-Shadowban Ochrana a Jitter Scheduler
- **Frekvence:** Striktní limit maximálně **1 Reel za 24 hodin**.
- **Jitter časovač:** Plánované posty se publikují v optimálním okně 17:30–21:30 s náhodným posunem $\pm 18$ minut (eliminace strojových vzorců).
- **Rotace hashtagů:** Náhodný výběr 8–12 tagů z 5 kurátorovaných hodinářských klastrů (#watchmaking, #horology, #vintagewatch, #restoration, #independentwatchmaker). Žádný generický spam.

### 6.4 Správa Tokenů & Nouzový Kill-Switch
- **Long-Lived Page Access Token (60 dní):** Background worker kontroluje platnost každých 7 dní. V T-15 dní před expirací automaticky provede `fb_exchange_token` a prodlouží token o dalších 60 dní.
- **Nouzový Kill-Switch:** Tlačítko `[ 🚨 Smazat z Instagramu ]` okamžitě zavolá `DELETE graph.facebook.com/v19.0/{published_media_id}`, stáhne příspěvek a zaloguje bezpečnostní záznam do `AuditLog`.

---

## 7. Aktivní Učící se Smyčka (Closed Feedback Loop)

### 7.1 Měření Výkonu (Meta Insights API)
Sběr dat probíhá ve třech vlnách: **T + 24h** (prvotní distribuce), **T + 72h** (stabilizovaná retence), **T + 7 dní** (finální konsolidace).
- $R_{3s}$: 3-Second Retention Rate (% diváků, kteří neodešli v prvních 3 s).
- $W_{avg}$: Průměrné procento zhlédnuté délky videa.
- $S_{rate}$: Poměr uložení videa k impresím (Saves / Impressions – klíčový signál kvality).
- $C_{rate}$: Completion Rate (% diváků, kteří dokoukali do konce).

### 7.2 Skalární Reward Funkce ($J$)
$$J = 0.40 \cdot R_{3s} + 0.30 \cdot W_{avg} + 0.20 \cdot C_{rate} + 0.10 \cdot S_{rate}$$

### 7.3 Bayesovská Optimalizace s Pevnými Mantinely (Clamped Bounds)
Gaussian Process Regression s akviziční funkcí Expected Improvement ladí vektor hyperparametrů $\mathbf{\theta}$ v bezpečných intervalech:
1. **Délka Super Hooku ($T_{hook}$):** Striktně $[1.8\text{ s}, 3.2\text{ s}]$.
2. **Poměr váhy obraz/zvuk ($w_v / w_a$):** Interval $[0.8, 2.0]$.
3. **Rychlost IDLE hyperlapse:** $[1200\%, 2500\%]$ (méně nudí, více rozmaže obraz).
4. **Cinematic Push-in zoom:** $[3\%, 8\%]$ (vyšší hodnota degraduje 4K ostrost).
5. **Transient ASMR gain boost:** $[2.0\text{ dB}, 5.5\text{ dB}]$.
- **Segmentace:** Model se učí odděleně pro 3 kategorie hodinek: *Moderní sportovní*, *Vintage oblekovky*, *Vysoké hodinářské komplikace*.

---

## 8. Databázové Schéma, Bezpečnost a Spolehlivost SQLite

### 8.1 SQLite Produkční Konfigurace (Nulové pády na zámcích)
Při startu Next.js aplikace se v `src/lib/prisma.ts` automaticky vynutí:
```sql
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 10000;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
```

### 8.2 Kryptografická Idempotence
Proti duplicitnímu odeslání na Instagram při síťovém timeoutu:
1. Vygenerování `idempotency_key = SHA256(orderId + assetId + videoHash + timestamp)`.
2. Atomický pessimistic lock transakce v Prisma:
   ```typescript
   await prisma.$transaction(async (tx) => {
     const asset = await tx.marketingAsset.findUnique({ where: { id: assetId } });
     if (asset.status === 'PUBLISHING' || asset.status === 'PUBLISHED') {
       throw new Error('DUPLICATE_PUBLISH_PREVENTED');
     }
     await tx.marketingAsset.update({
       where: { id: assetId },
       data: { status: 'PUBLISHING', idempotency_key: idempotencyKey, locked_at: new Date() }
     });
   });
   ```
3. Uložení Meta `creation_id` před publikací – při výpadku spojení se video nikdy nenahrává znovu, ale pouze se dotáže na stav existujícího kontejneru.

### 8.3 Datové Modely Prisma (pro `prisma/schema.prisma`)
```prisma
model OrderEvent {
  id          Int      @id @default(autoincrement())
  zakazka_id  Int
  stary_stav  String?
  novy_stav   String
  trigger     String   // "MANUAL_UI", "API_TIMEGRAPHER", "AUTO_WEBHOOK"
  metadata    String?  // JSON s doplňujícími parametry
  vytvoreno   DateTime @default(now())
  zakazka     Zakazka  @relation(fields: [zakazka_id], references: [id], onDelete: Cascade)
}

model MarketingAsset {
  id              Int       @id @default(autoincrement())
  zakazka_id      Int
  typ             String    // "REEL", "CAROUSEL", "STORY", "LISTING_EBAY", "LISTING_CHRONO24"
  platforma       String    // "INSTAGRAM", "EBAY", "CHRONO24", "WHATSAPP"
  status          String    @default("PENDING_APPROVAL") // "QUEUED", "RENDERING", "READY_FOR_APPROVAL", "PUBLISHING", "PUBLISHED", "FAILED_RENDER", "FAILED_API", "REJECTED", "ROLLED_BACK"
  
  media_url       String    
  thumbnail_url   String?
  caption         String
  hashtags        String?
  target_price    Float?
  
  idempotency_key String?   @unique
  container_id    String?   // Meta creation_id
  published_id    String?   // Meta ig_media_id
  error_message   String?
  
  hook_variant    Int       @default(1)
  hook_candidates String?   // JSON pole TOP 5 momentů
  
  optimal_post_at DateTime?
  approved_at     DateTime?
  published_at    DateTime?
  locked_at       DateTime?
  
  zakazka         Zakazka   @relation(fields: [zakazka_id], references: [id], onDelete: Cascade)
}

model SocialIntegrationConfig {
  id                     Int       @id @default(1)
  ig_business_account_id String
  facebook_page_id       String
  long_lived_token       String
  token_expires_at       DateTime
  last_health_check      DateTime  @default(now())
  is_active              Boolean   @default(true)
}
```

---

## 9. Dekompozice Úloh pro Plane (Project Roadmap & Epics)

Projekt je rozdělen do 5 ucelených modulů (Epics) a 20 konkrétních atomických úloh:

### Epic 1: Hardware Sync & Atelier Ingestion
- **TSK-01:** Implementace USB pedál loggeru (RP2040 HID, 25ms debounce, 1kHz vzorkování do parquet).
- **TSK-02:** Opto-akustický Sync Beacon protokol (odpočet 3..2..1, záblesk monitoru + 1000 Hz Dirac impuls, ±16.6ms přesnost).
- **TSK-03:** Automatický CFR transkód z iPhonu přes Intel QuickSync (`h264_qsv` do 1080p proxy).
- **TSK-04:** Automatické zakládání workspace adresářů zakázek a watch folder daemon na disku.

### Epic 2: Computer Vision & AI Video Cutter
- **TSK-05:** Fine-tuning a ONNX export YOLOv8n hodinářského modelu pro detekci kalibrů a setrvaček.
- **TSK-06:** Kinematický Kalmanův filtr s Mahalanobis distance gatingem a ochranou proti odleskům lampy.
- **TSK-07:** Speed ramping engine (kubické Bezierovy křivky, 2000% hyperlapse se slitím snímků, 5% cinematic push-in).
- **TSK-08:** The Super Hook detektor (multimodální vizuální delta + ASMR špička na index 0:00, TOP 5 cache).
- **TSK-09:** Akustický mastering (high-pass 80Hz, transient shaper, normalizace -14 LUFS) a 3D LUT grading oceli.

### Epic 3: Decoupled Dual State Machine & Hub UI
- **TSK-10:** Rozšíření Prisma schématu o `OrderEvent`, `MarketingAsset` a `SocialIntegrationConfig` (SQLite WAL mód).
- **TSK-11:** Event-driven stavový přechod v `PUT /api/orders/[id]` s odděleným stavem marketingu.
- **TSK-12:** "Growth & Approvals Command Bar" v Aurivon Hubu s 9:16 přehrávačem a 1-klik tlačítky.
- **TSK-13:** Server-Sent Events (SSE) notifikační kanál na `/api/media/events` pro live indikaci bez reloadu.
- **TSK-14:** Bleskový re-render alternativního hooku do 35 sekund z TOP 5 cache.

### Epic 4: Meta Graph API & Omnichannel Commerce
- **TSK-15:** Meta Graph API v19.0+ Reels upload sekvence s dvoufázovým pollingem a FFprobe pre-flight checkerem.
- **TSK-16:** Instagram Carousel generátor z fotek po servisu pro interní flipy.
- **TSK-17:** Long-Lived Token daemon s automatickou obnovou v T-15 dní a vizuálním health checkem v Hubu.
- **TSK-18:** Atomická synchronizace `inventory.js` & `inventory.json` v AurivonWeb při stavu *Na prodej* a *Prodáno*.
- **TSK-19:** AI listing engine pro mezinárodní prodejní portály eBay a Chrono24.

### Epic 5: Feedback Learning Loop & Analytics
- **TSK-20:** Třífázový Meta Insights scraper (T+24h, T+72h, T+7d) s ukládáním $R_{3s}$, $W_{avg}$, $S_{rate}$.
- **TSK-21:** Bayesovský optimalizátor střihových parametrů s pevnými mantinely (clamp bounds).
- **TSK-22:** Nouzový 1-klikový Kill-Switch s okamžitým smazáním z Instagramu přes Graph API DELETE endpoint.

---
**Status dokumentu:** Schváleno v plném rozsahu (10/10 Consensus). Připraveno k nasazení do projektového manažeru Plane.
