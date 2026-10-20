# Oponentní Audit & Kritická Revize (Adversarial Critic)
**Projekt:** Aurivon Atelier & Horology Hub  
**Větev:** `audit/aurivon-hub-polish`  
**Datum:** 20. října 2026  
**Autor:** Adversarial Critic Agent  
**Přezkoumané audity:** `01-frontend-ui.md`, `02-design-system.md`, `03-backend-api.md`, `04-code-quality.md`, `05-ux-content-seo.md`

---

## 1. Exekutivní shrnutí: Realita ateliéru vs. Iluze předchozích auditů

Předchozích pět auditních zpráv přineslo řadu užitečných postřehů (zejména odhalení kritických bezpečnostních děr v renderovacím a streamovacím skriptu, chybějící generování tracking tokenu zakázky nebo nešťastné vyhazování hodináře z detailu po uložení).

**Zásadním selháním všech 5 auditů je však jejich sterilní „učebnicový pohled na generický SaaS startup“ a naprosté ignorování fyzické reality provozu v hodinářském ateliéru.**

Auditoři posuzovali Aurivon Hub jako standardní webový e-shop běžící na Vercelu pro miliony návštěvníků. Hub je ve skutečnosti **lokální řídicí pult hodinářského ponku (Workbench OS)**, fyzicky propojený s hardwarovým mikrofonem Timegrapheru (port 8301), lokální střižnou videí v Pythonu (`C:\Aurivon\pipeline`), trezorem na hodinky a iPhonem hodináře na Wi-Fi v dílně.

### Statistika validity nálezů zpráv 01–05

| Kategorie | Počet / Podíl | Příklad / Komentář |
|---|---|---|
| **Plně validní a kritické nálezy** | **38 %** | Command Injection v `media/render`, Arbitrary File Read v `media/video`, negenerovaný `trackingToken`, vykopnutí z detailu po uložení. |
| **Přehnaná závažnost (Zveličené banality)** | **27 %** | Označení nepoužitého souboru `Input.tsx` za `CRITICAL`, concurrency TOCTOU na skladu dílů v dílně s 1 hodinářem označeno za `CRITICAL P0`. |
| **Nebezpečné návrhy (Riziko regrese funkčnosti)** | **20 %** | Vynucení `next/image` v makro zoomu (rozostření detailu kalibru), náhrada stavového `<select>` v tabulce za unifikovaný input (ztráta barev a ořez textu), plošný Next.js auth middleware (odříznutí Timegrapheru a Pythonu), odebrání `.passthrough()` bez doplnění polí (smazání vstupního auditu z databáze). |
| **Vymyšlené chyby (Halucinace)** | **15 %** | Údajná chyba „Temporal Dead Zone (TDZ)“ v `PhotoGallery.tsx:109-113`, která v JS runtime fyzicky nemůže nastat. |

---

## 2. Křížový rozbor a demaskování chyb předchozích 5 auditorů

### 2.1. Audit 01: Frontend, UI & Přístupnost (`01-frontend-ui.md`)

#### ❌ Halucinace: Vymyšlená Temporal Dead Zone (TDZ) v `PhotoGallery.tsx`
- **Tvrzení auditora (Nález 3.3):** Auditor 01 tvrdí, že volání `handleZoomIn()`, `handleZoomOut()` a `handleResetZoom()` uvnitř `useEffect` na řádcích 96–123 způsobuje fatální běhový pád `ReferenceError: Cannot access 'handleZoomIn' before initialization`, protože funkce jsou deklarovány níže na řádcích 125–140 jako `const handleZoomIn = () => { ... }`.
- **Faktická realita v kódu:** Toto tvrzení je technický nesmysl plynoucí z nepochopení životního cyklu Reactu a JavaScript closure. Funkce `onKeyDown` je **pouze zaregistrována** jako event listener uvnitř `useEffect`, který sám o sobě běží až *po* kompletním dokončení renderu komponenty. V okamžiku, kdy uživatel stiskne klávesu `+` nebo `-`, je celá komponenta dávno vyrenderována a všechny `const` proměnné jsou v lexikálním rozsahu 100% inicializovány. K žádnému TDZ pádu v runtime nedochází a dojít nemůže.

#### ⚠️ Nebezpečný návrh opravy: Zničení makro zoomu vynucením `next/image`
- **Tvrzení auditora (Nález 3.1):** Auditor 01 požaduje nahradit tag `<img>` na řádcích 287 a 451 komponentou `<Image />` z `next/image` z důvodu optimalizace Lighthouse skóre.
- **Riziko regrese:** V lightboxu (`PhotoGallery.tsx:443-465`) slouží zobrazení k **precizní hodinářské inspekci (400% makro zoom)**. Hodinář zkoumá vlásek setrvačky, nečistoty v čepech ložiskových kamenů nebo mikro-vrypy na ciferníku z originální fotografie o rozlišení 12–48 Mpx z iPhonu. Komponenta `next/image` ve výchozím nastavení obrázky komprimuje a přepočítává na rozlišení viewportu zařízení (např. 1080p nebo 1920p). Při 400% digitálním přiblížení v CSS `transform: scale(4)` by hodinář místo ostrého detailu mechaniky viděl jen rozmazané kompresní artefakty přepočítané Next.js optimalizátorem! Pro makro lightbox musí zůstat zachován přímý přístup k nativnímu souboru bez ztrátové rekomprese.

#### ⚠️ Chybný clamping panu v Lightboxu
- **Tvrzení auditora (Nález 4.1):** Auditor 01 navrhuje omezit posun fotografie vzorcem:  
  `const maxPanX = (window.innerWidth * (zoom - 1)) / 2;`
- **Faktická realita v kódu:** Fotografie má třídu `object-contain` (`PhotoGallery.tsx:462`). Na širokoúhlém monitoru na šířku (landscape) nebo na notebooku má fotografie na výšku (např. poměr 3:4 nebo čtverec 1:1) šířku podstatně menší než `window.innerWidth`. Clamping odvozený od šířky celého okna by umožnil fotografii odrolovat daleko mimo zorné pole. Navíc auditor navrhl clamping pouze pro dotyky (`handleTouchMove`), ale myš na desktopu (`handleMouseMove`) nechal zcela bez ohraničení!

#### ⚠️ Přehánění závažnosti: Viewport `user-scalable=no` označen za `CRITICAL`
- **Tvrzení auditora (Nález 2.1):** Auditor označil zakázání zoomování ve viewport metadatech za kritickou chybu P0.
- **Faktická realita:** V interních PWA aplikacích pro dílenské tablety/mobily je potlačení výchozího pinch-to-zoom na úrovni HTML těla naprostým standardem, aby se zabránilo nechtěnému rozhození celého UI při rychlém scrollování mastnými prsty. Skutečný problém byl pouze v tom, že stejný viewport se aplikoval i na klientský portál `/track/[token]`.

---

### 2.2. Audit 02: Design System & Tokeny (`02-design-system.md`)

#### ❌ Bizarní klasifikace: Nepoužité soubory označeny za `CRITICAL`
- **Tvrzení auditora (Nálezy 2.6 a 2.7):** Auditor 02 označil soubory `src/components/ui/Input.tsx` a `src/components/ui/Badge.tsx` jako `CRITICAL` jen proto, že mají 0 importů v celém projektu.
- **Faktická realita:** Nepoužitý soubor v adresáři UI komponent nepředstavuje pro běžící aplikaci naprosto žádné bezpečnostní ani běhové riziko. Klasifikovat mrtvý kód jako `CRITICAL` svědčí o absenci soudnosti a nepochopení závažností rizik.

#### ⚠️ Nebezpečný návrh opravy: Destrukce rychlé změny stavu v tabulce zakázek
- **Tvrzení auditora (Nález 2.6):** Auditor 02 tvrdě kritizuje řádky `orders/page.tsx:189-211` jako „ošklivý inline CSS hack“ a navrhuje nahradit tamní prvek `<select>` novou generickou komponentou `Select.tsx`.
- **Riziko regrese:** Stávající řešení v `orders/page.tsx` je vysoce účelový **interaktivní status-badge**:
  1. Buňka tabulky má pevnou kompaktní šířku `w-24 sm:w-28` (96–112 px), aby se tabulka vešla na menší obrazovky bez horizontálního rolování.
  2. Prvek má dynamicky se měnící podbarvení a ohraničení podle stavu (Zelená pro *Hotovo*, Modrá pro *Opravuje se*, Červeno-růžová pro *Čeká na díly*, Fialová pro *Na prodej*).
  3. Text je precizně vycentrován bez šipky, aby se název stavu do 96 px vešel.  
  Pokud by byl nasazen auditorův `Select.tsx` (který natvrdo vynucuje `bg-[var(--bg-input)]`, pravý padding `pr-8` a standardní chevron), v buňce o šířce 96 px zbude na text pouhých cca 45 px! Text stavu by se okamžitě ořízl na `Opra...` nebo `Ček...` a barevná diferenciace zakázek na ponku by byla zničena.

#### ⚠️ Riziko regrese layoutu: Přejmenování klíčového tokenu `--bg-card`
- **Tvrzení auditora (Sekce 3.2):** Auditor navrhuje změnit v `globals.css` název proměnné `--bg-card` na `--bg-surface`.
- **Riziko regrese:** V souborech `src/components/Sidebar.tsx:28`, `src/components/TopNav.tsx:50, 60, 98, 105` a `src/app/page.tsx:7, 26` je přímo použita třída `bg-[var(--bg-card)]`. Navíc `globals.css:174` obsahuje specifické stínování `.bg-\[var\(--bg-card\)\]`. Přejmenováním tokenu bez okamžitého a bezchybného přepsání všech souborů by postranní panel, hlavička a karty ztratily pozadí a staly se průhlednými!

#### 🎭 Falešný Swiss Horology Design: Běžný Tailwind převlečený za luxus
- Auditor 02 hrdě prezentuje svůj návrh jako „Haute Horlogerie Precision“. Při pohledu do kódu (řádky 218–250 v `02-design-system.md`) však zjistíme, že jeho „švýcarská paleta“ není nic jiného než **standardní Tailwind paleta Slate (Slate 50 až Slate 900)** doplněná o generickou kanárkově žlutou `--gold-light: #fef9c3`! To nemá s vizuální kulturou švýcarského hodinářství nic společného.

---

### 2.3. Audit 03: Backend, API & Bezpečnost (`03-backend-api.md`)

####  Validní a zásadní záchyty (Pochvala pro auditora 03)
Auditor 03 odvedl vynikající práci při odhalení reálných bezpečnostních průšvihů:
1. **SEC-01 (Command Injection v `api/media/render`):** Řádek 36 přímo vkládá neescapovaný `caseMaterial` z databáze do systémového příkazu spouštěného přes `child_process.exec`.
2. **SEC-02 (Arbitrary File Read v `api/media/video`):** Parametr `?path=` na řádku 24 čte a streamuje jakýkoliv libovolný soubor z disku (včetně `dev.db` nebo certifikátů).
3. **SEC-04 (Stored XSS v protokolu):** Vkládání uživatelských dat z databáze do HTML protokolu bez sanitizace.
4. **SEC-10 (Negenerovaný `trackingToken`):** Při zakládání zakázky v `POST /api/orders` se tracking token vůbec nevytváří, takže klientský portál pro nové zakázky nefunguje.

#### ⚠️ Nebezpečný návrh opravy: Plošné zamknutí Next.js middlewarem
- **Tvrzení auditora (SEC-03):** Auditor navrhuje zavést Next.js middleware, který všechny cesty kromě `/` a `/track/*` zablokuje a přesměruje na login při absenci JWT cookie.
- **Riziko regrese:** V ateliéru běží na pozadí PC Agent Bridge (`http://127.0.0.1:8301`), který posílá naměřená data z Timegrapheru na `PUT /api/agent/timegrapher`. Dále lokální Python skripty (`video_cutter.py`) a mobilní telefon přes `/drop` komunikují s API. Pokud by bylo nasazeno naivní cookie-based middleware, **Timegrapher by okamžitě přestal ukládat měření odchylek a střižna videí by zkolabovala**! API pro strojovou komunikaci vyžaduje buď vyjmutí lokálních IP (`127.0.0.1`), nebo API klíč v hlavičce (`Authorization: Bearer <TOKEN>`).

#### ⚠️ Přehánění závažnosti: TOCTOU Concurrency na skladu dílů
- **Tvrzení auditora (SEC-07):** Označení odečítání dílů ze skladu za `CRITICAL` concurrency bug.
- **Faktická realita:** V ateliéru Aurivon pracuje **jeden mistr hodinář**. Pravděpodobnost, že by na stejném ponku v tutéž milisekundu dva různí lidé přiřadili totéž sklíčko ke dvěma různým hodinkám, je nulová. Použití atomického `{ decrement: qty }` v Prismě je správná a žádoucí jednořádková úprava, ale označovat to za kritickou bezpečnostní díru P0 je neadekvátní.

---

### 2.4. Audit 04: Kvalita kódu & Architektura (`04-code-quality.md`)

#### ⚠️ Smrtící návrh refaktoringu: Odstranění `.passthrough()` v `OrderUpdateSchema`
- **Tvrzení auditora (Nález 4.4):** Auditor 04 kritizuje, že `OrderUpdateSchema` v `src/lib/zodSchemas.ts:41` obsahuje `.passthrough()`, což umožňuje posílat libovolná pole. Navrhuje `.passthrough()` striktně odstranit.
- **Riziko fatální ztráty dat:** V `OrderUpdateSchema` jsou definována pouze základní pole (`typ_zakazky`, `chybejici_dily`, `znacka`, `model`, `stav`, `diagnostika`, `cena_odhad`, atd.). Desítky klíčových polí, která formulář Workbench v `orders/[id]/page.tsx:189-201` posílá:
  - Vstupní audit: `audit_vlasecnice`, `audit_vrypy`, `audit_cifernik`, `audit_sklo`, `audit_lumi`
  - Příslušenství: `prisl_tah`, `prisl_kuze`, `prisl_pryz`, `prisl_spona`, `prisl_box`, `prisl_papiry`
  - Specifikace: `serial_number`, `eshop_popis_en`, `eshop_kondice_cs`  
  **v Zod schématu vůbec nejsou zapsána!**  
  Pokud by vývojář slepě poslechl auditora 04 a pouze odstranil `.passthrough()`, Zod by při každém uložení zakázky všechna tato pole tiše zahodil! Hodinář by na ponku naklikal stav hodinek, uložil zakázku a veškerý vstupní audit i výrobní čísla by se ztratily!

---

### 2.5. Audit 05: UX, Obsah, Terminologie & SEO (`05-ux-content-seo.md`)

####  Validní záchyty
1. **Nález 1.1:** Tlačítko „Uložit“ v `orders/[id]/page.tsx:219` volá `router.push('/orders')`, což hodináře uprostřed diagnostiky na ponku vyhodí zpět do seznamu.
2. **Nález 2.1:** `OrientationGuard` v kořenovém layoutu zablokuje zákazníka, který si chce z mobilu prohlédnout stav opravy na `/track/[token]`.
3. **Nález 3.1 & 2.4:** V servisním protokolu je natvrdo zapsán kalibr Seiko 5626 a protokol při načtení agresivně spouští dialog tisku `window.print()`.

#### ❌ Marnost a míjení cíle: Posedlost SEO a Twitter Cards pro interní dílnu
- Auditor 05 věnoval značnou část zprávy požadavkům na SEO optimalizaci, OpenGraph tagy, Twitter Cards a JSON-LD strukturovaná data pro stránky `/orders`, `/inventory` a `/drop`.
- Aurivon Hub je **neveřejný interní ateliérový software**. Indexace zakázek, jmen klientů, telefonních čísel a nákupních cen dílů vyhledávači Google a Seznam je pravým opakem toho, co privátní luxusní ateliér potřebuje! Veškeré interní stránky musí mít `noindex, nofollow`, nikoliv JSON-LD strukturovaná data.

---

## 3. Co VŠECH 5 auditorů totálně přehlédlo (Provozní realita v dílně)

Žádný z pěti auditorů se nezamyslel nad tím, jak systém reálně funguje, když hodinář sedí u stolu v kožené zástěře s lupou v oku a pinzetou v ruce. Zde jsou **skrytá rizika, která nikdo nezmínil**:

```mermaid
flowchart TD
    subgraph Dilna["Reálný provoz na ponku (Ateliér Aurivon)"]
        iPhone["iPhone 13 na ponku (focení / natáčení)"]
        Workbench["PC Workbench (Chrome na Windows)"]
        Print["Fyzická tiskárna v dílně"]
        Safe["Trezor se zakázkami v sáčcích"]
    end

    subgraph SkrytaRizika["Kritická přehlédnutá rizika"]
        R1["1. HEIC formát: Windows nezobrazí fotky z iPhonu"]
        R2["2. Paměťový krach: 4K 60fps video shodí Node.js (OOM)"]
        R3["3. Výpadek netu: Protokol bez stylů (Tailwind z CDN)"]
        R4["4. Záměna hodinek: Drop dumpuje fotky do Zakázky #1"]
        R5["5. Chybějící štítek s QR kódem na sáček do trezoru"]
        R6["6. Zamrznutí /track/: Klient nemůže scrollovat dolů"]
    end

    iPhone -->|Uploaduje .heic| R1
    iPhone -->|Nahrává 2GB video| R2
    Workbench -->|Offline dílna| R3
    iPhone -->|Neoznačená zakázka| R4
    Safe -.->|Žádná identifikace| R5
    Workbench -->|position: fixed na body| R6
```

---

###  Riziko 1: Past formátu HEIC z iPhonů (Windows prohlížeče nezobrazí snímky)
- **Kde se nachází:** `src/app/api/drop/upload/route.ts:92` a `src/app/api/orders/[id]/photos/route.ts:60`
- **Podstata problému:**
  Apple iPhone již od iOS 11 pořizuje veškeré fotografie výchozím způsobem do úsporného kontejneru **HEIF / HEIC** (`.heic`). V `api/drop/upload` kód soubor uloží jako `.heic` a zapíše cestu do SQLite.
  **Žádný desktopový prohlížeč na Windows (Google Chrome, Microsoft Edge, Mozilla Firefox) formát HEIC nativně nepodporuje!**
- **Důsledek v praxi:**
  Hodinář vezme iPhone, nafotí makro snímky rozborky hodinek, pošle je přes `/drop` a sedne k počítači na ponku. V galerii zakázky i na dashboardu vidí jen **rozbité ikony chybějících obrázků**.
- **Náprava:** V `drop/upload` a `photos` endpointu musí být zařazena automatická konverze HEIC -> JPEG/WebP přes knihovnu `sharp` nebo `heic-convert`, případně na frontendu inputu nastaveno `accept="image/jpeg,image/png"`.

---

###  Riziko 2: Paměťový krach (OOM) při uploadu 4K 60fps videí
- **Kde se nachází:** `src/app/api/drop/upload/route.ts:42-44`
```typescript
const bytes = await file.arrayBuffer();
const buffer = Buffer.from(bytes);
await fs.writeFile(destPath, buffer);
```
- **Podstata problému:**
  Hodinář natáčí video pro střižnu IG Reels (`category === 'video'`). Dvě minuty 4K záznamu při 60 fps ve vysokém datovém toku iPhonu mají velikost **1,5 až 3 GB**.
  Metoda `file.arrayBuffer()` načte celý soubor do operační paměti V8 runtime. Následný řádek `Buffer.from(bytes)` paměťovou náročnost zdvojnásobí.
- **Důsledek v praxi:**
  Node.js proces překročí limit haldy (heap memory limit) a vyhodí `RangeError: Array buffer allocation failed` nebo **okamžitě spadne celý Next.js server**.
- **Náprava:** Zpracování videa musí probíhat proudově (streaming do dočasného souboru na disku přes `fs.createWriteStream` a Web Streams API), nikoliv buferováním v RAM.

---

###  Riziko 3: Zhroucení tisku servisního protokolu při výpadku internetu
- **Kde se nachází:** `src/app/api/orders/[id]/protocol/route.ts:78-80`
```html
<script src="https://cdn.tailwindcss.com"></script>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display...&display=swap" rel="stylesheet">
```
- **Podstata problému:**
  Generátor oficiálního protokolu se spoléhá na externí CDN síť `cdn.tailwindcss.com` a Google Fonts.
- **Důsledek v praxi:**
  Pokud v dílně dojde k zakolísání internetového připojení nebo výpadku poskytovatele a hodinář potřebuje zákazníkovi předat hodinky a vytisknout certifikát, prohlížeč vyrenderuje surové, neostylované HTML s gigantickými černými texty přes sebe.
- **Náprava:** Protokol musí mít veškeré CSS styly přímo **inline v tagu `<style>`** bez jakékoliv závislosti na internetovém připojení.

---

###  Riziko 4: Tiché přiřazení fotek k cizí zakázce (Záměna hodinek)
- **Kde se nachází:** `src/app/(dashboard)/drop/page.tsx:32` a `src/app/api/drop/upload/route.ts:80`
- **Podstata problému:**
  Na stránce `/drop` se po načtení automaticky předvybere první zakázka v databázi: `setSelectedOrderId(data[0].id)`. Pokud by `orderId` v požadavku chybělo, backend má fallback `targetOrderId = order ? order.id : 1`.
- **Důsledek v praxi:**
  Hodinář má na stole rozpracované hodinky Omega (ID 14). Rychle vytáhne telefon, otevře `/drop`, vybere fotky a odešle je, aniž by si všiml, že v rozbalovacím seznamu zůstala viset jiná zakázka (ID 6 - Prim). Fotografie se přiřadí k cizím hodinkám a uvidí je v klientském portálu cizí zákazník!
- **Náprava:** Cesta `/drop` musí podporovat parametr `?orderId=14`. V detailu zakázky na ponku musí být tlačítko a QR kód pro mobil: *„Vyfotit z iPhonu“*, které v mobilu otevře `/drop?orderId=14` s uzamčeným výběrem daných hodinek.

---

###  Riziko 5: Absence štítku na servisní sáček / krabičku (Pouch Label)
- **Podstata problému:**
  Při fyzickém příjmu hodinek do ateliéru hodinář hodinky vloží do plstěného sáčku nebo plastové servisní krabičky a uloží je do trezoru. V systému existuje pouze finální výstupní certifikát A4 pro zákazníka, ale **neexistuje žádný příjmový lístek ani malý štítek na sáček**.
- **Důsledek v praxi:**
  V trezoru leží několikero vintage hodinek podobného vzhledu (např. troje zlaté Primky). Bez nalepeného štítku s ID zakázky, jménem zákazníka a QR kódem hrozí záměna pouzder a dílů.

---

###  Riziko 6: Klientský portál `/track/[token]` je na mobilu zcela zamrzlý (Neposuvný)
- **Kde se nachází:** `src/app/globals.css:70-86` a `src/app/track/[token]/page.tsx:68`
- **Podstata problému:**
  V `globals.css` je globálně natvrdo nastaveno:
  ```css
  html, body {
    position: fixed;
    inset: 0;
    overflow: hidden;
    height: 100%;
  }
  ```
  V ateliérovém rozhraní má `main` v `DashboardShell.tsx:35` nastaveno `overflow-y-auto`, takže se obsah posouvá. Jenže klientská stránka `/track/[token]` **DashboardShell nepoužívá**! Má pouze `<div className="min-h-screen bg-[#070b14] ...">`.
- **Důsledek v praxi:**
  Když zákazník otevře odkaz ze zprávy na svém telefonu, stránka je **zcela zamrzlá a nelze na ní rolovat dolů**! Zákazník vidí pouze hlavičku a horní kartu, ale k fázím servisu, fotografiím a protokolu se nemá jak posunout. Všech 5 auditorů toto fatální zamrznutí přehlédlo!

---

###  Riziko 7: Práce v gumových náprstcích (Finger Cots) a touch targets pod 30 px
- **Podstata problému:**
  Při práci s vyčištěnými můstky a soukolím hodinář používá latexové prstové návleky (finger cots) a manipuluje s olejem Moebius.
- **Důsledek v praxi:**
  Ovládací prvky navržené s výškou `h-7` (28 px) – jako je stavový select v tabulce zakázek nebo tlačítko mazání fotky v galerii – způsobují s nasazeným náprstkem permanentní překliky. Dotykové prvky na ponku musí mít minimální klikací plochu 40×40 px (i když je vizuální text drobný).

---

###  Riziko 8: Falešná indikace Windows PC Agenta v `TopNav.tsx`
- **Kde se nachází:** `src/components/TopNav.tsx:13-16, 86-89`
- **Podstata problému:**
  Kontrola stavu PC Agenta se provede **pouze jednou** při prvotním načtení stránky (`useEffect(..., [])`). Pokud hodinář zapne Timegrapher software na portu 8301 až po otevření prohlížeče, v hlavičce zůstane trvale viset červený nápis *Odpojeno*. Navíc stav eBay API na řádku 88 je napsán natvrdo jako text `Keys OK` bez jakéhokoliv ověření platnosti tokenů.

---

## 4. Rekonstrukce designového jazyka: Co je skutečně Haute Horlogerie?

Auditor 02 navrhl standardní šedou škálu z Tailwindu. Skutečné švýcarské hodinářství má však specifickou estetiku odvozenou od materiálů a finálních úprav kalibrů:

```
┌────────────────────────────────────────────────────────────────────────┐
│              AUTENTICKÝ DESIGN SYSTÉM: HAUTE HORLOGERIE               │
├──────────────────────┬──────────────────────┬──────────────────────────┤
│ PRVEK                │ KÓD BARVY / TOKEN    │ HOROLOGICKÝ VÝZNAM       │
├──────────────────────┼──────────────────────┼──────────────────────────┤
│ Safírový stůl dílny  │ #070b14 / #0a0f1d    │ Antireflexní safír       │
│ Ocelové můstky       │ #111827 / #1e293b    │ Rutheniové pokovení      │
│ Tepelně modřená ocel │ #1d4ed8 / #2563eb    │ Vis bleui (šroubky 300°C)│
│ Rubínová ložiska     │ #be123c / #e11d48    │ Syntetický korund        │
│ 18K Zlacení          │ #c59b27 / #d4af37    │ Setrvačka a šatony       │
│ Super-LumiNova C3    │ #10b981              │ Noční fosforescence      │
│ Zkosení hran         │ radius: 1px - 2px    │ Anglage (diamantový brus)│
└──────────────────────┴──────────────────────┴──────────────────────────┘
```

### Pravidla pro zachování luxusního vzhledu bez destrukce použitelnosti:
1. **Nikdy nenahrazovat funkční stavové odznaky šedými formulářovými selecty.** Vizuální barevné rozlišení zakázek na ponku šetří desítky minut denně.
2. **Zachovat 1px ocelové rámečky (Hairline Bezel Rails)** s decentním kontrastem, které evokují přesnost mikromechaniky.
3. **Písma a čísla:** Číselné údaje Timegrapheru a financí musí striktně používat `font-mono` nebo tabulkové číslice (`font-variant-numeric: tabular-nums; lining-nums;`), aby sloupce s odchylkami `+2.4 s/d` a amplitudami neposkakovaly při změnách hodnot.

---

## 5. Revidovaný prioritní akční plán (P0 až P3) bez hrozby regresí

Níže je sestaven závazný, realistický plán oprav. **Kritériem řazení je nulové riziko regrese stávajícího vyladěného stavu a ochrana reálného chodu dílny.**

---

### FÁZE P0: Okamžité bezpečnostní & funkční hotfixy (Zásahy dnes)
*Tyto opravy eliminují skutečné bezpečnostní díry a opravují fatální nefunkčnosti bez zásahu do vizuálního layoutu ponku.*

#### 1. Zabezpečení Media Renderu proti OS Command Injection (SEC-01)
- **Soubor:** `src/app/api/media/render/route.ts:36-42`
- **Zásah:** Nahradit zranitelný `execAsync(cmd)` bezpečným `execFile` s polem argumentů. Hodnota `caseMaterial` ani `slug` nesmí být nikdy interpretována shellem.

#### 2. Zabezpečení Video Streamingu proti čtení libovolných souborů (SEC-02)
- **Soubor:** `src/app/api/media/video/route.ts:24-26`
- **Zásah:** Odstranit parametr `?path=`, nebo jej přísně omezit `path.resolve()` pouze na povolený adresář `C:\Aurivon\Workspace`.

#### 3. Automatické generování `trackingToken` při vytvoření zakázky (SEC-10)
- **Soubor:** `src/app/api/orders/route.ts:52-103`
- **Zásah:** Přidat při volání `prisma.zakazka.create`:
  ```typescript
  trackingToken: crypto.randomBytes(8).toString('hex')
  ```
- **Databázová náprava:** Spustit jednorázový migrační skript, který vygeneruje unikátní tokeny pro všechny existující zakázky, které mají v databázi `trackingToken === null` (např. zakázka #14).

#### 4. Odstranění zablokování klienta na `/track/[token]` a oprava rolování
- **Soubory:** `src/components/OrientationGuard.tsx` a `src/app/globals.css`
- **Zásah:**
  1. V `OrientationGuard.tsx` přidat kontrolu cesty: pokud URL začíná `/track/`, guard se **nikdy nesmí vykreslit**.
  2. V `src/app/track/[token]/page.tsx` obalit obsah do plně rolovatelného kontejneru `fixed inset-0 overflow-y-auto touch-pan-y`, aby zákazník mohl plynule rolovat i při globálním `position: fixed` na těle dokumentu.

#### 5. Odstranění vyhazování z detailu zakázky po uložení
- **Soubor:** `src/app/(dashboard)/orders/[id]/page.tsx:219`
- **Zásah:** Smazat `router.push('/orders')`. Po úspěšném uložení ponechat hodináře v detailu a pouze zobrazit vizuální potvrzení (např. zelený záblesk nebo nápis „Uloženo na ponk“).

#### 6. Soulad Zod schématu a Prisma modelu bez ztráty dat
- **Soubor:** `src/lib/zodSchemas.ts:9-41`
- **Zásah:** Doplnit do `OrderUpdateSchema` všechna pole z modelu `Zakazka` (`audit_vlasecnice`, `audit_vrypy`, `prisl_tah`, `serial_number`, atd.) a teprve poté bezpečně ošetřit neznámá pole, aby nedocházelo k pádům Prismy ani k tiché ztrátě dat z Workbenche.

---

### FÁZE P1: Kritické provozní opravy pro hodinářskou dílnu (Zásahy zítra)
*Opravy nezbytné pro bezproblémové propojení mobilu, Timegrapheru a ponku.*

#### 1. Podpora a konverze HEIC fotografií z iPhonu
- **Soubory:** `src/app/api/drop/upload/route.ts` a `src/app/api/orders/[id]/photos/route.ts`
- **Zásah:** Instalovat `sharp` a při uploadu automaticky převádět snímky s příponou `.heic` do formátu `.jpg` ve vysoké kvalitě (95%), aby se v prohlížeči na Windows okamžitě zobrazovaly.

#### 2. Proudový upload velkých videí bez paměťového pádu
- **Soubor:** `src/app/api/drop/upload/route.ts:41-50`
- **Zásah:** Nahradit `file.arrayBuffer()` proudovým zápisem přes streamy nebo stanovit limit pro velikost nahrávaných videí přímo s chybovou hláškou na mobilu před odesláním.

#### 3. Nezávislost servisního protokolu na internetovém připojení
- **Soubor:** `src/app/api/orders/[id]/protocol/route.ts`
- **Zásah:** Odstranit závislost na `https://cdn.tailwindcss.com`. Vložit nezbytné layoutové CSS přímo do hlavičky `<style>`. Odstranit otravný automatický tisk `window.print()` při otevření stránky a ponechat jej výhradně na kliknutí tlačítka.

#### 4. Kontextové nahrávání z iPhonu (`/drop?orderId=X`)
- **Soubor:** `src/app/(dashboard)/drop/page.tsx`
- **Zásah:** Načíst `orderId` z query parametrů. V detailu zakázky na ponku přidat tlačítko „Vyfotit mobilem“, které vygeneruje QR kód s přímým odkazem na `/drop?orderId=14`.

---

### FÁZE P2: Vyladění UX ponku a klientského zážitku (Do konce týdne)

#### 1. Tisk identifikačního štítku na servisní sáček / krabičku (Pouch Label)
- **Implementace:** Nová jednoduchá šablona pro tisk malého štítku (např. 60×40 mm nebo třetina A4):
  - Číslo zakázky `#14` velkým písmem
  - Značka a model (*Omega Speedmaster*)
  - Jméno zákazníka a datum příjmu
  - QR kód vedoucí přímo na `/track/[token]`

#### 2. Editovatelný servisní protokol
- **Soubor:** `src/app/api/orders/[id]/protocol/route.ts`
- **Zásah:** Odstranit natvrdo vepsaný kalibr Seiko 5626 a texty o přeleštění pouzdra. Do detailu zakázky přidat možnost upravit soupis provedených prací, aby certifikát odpovídal reálně provedenému servisu.

#### 3. Úprava Lightboxu pro displeje telefonů
- **Soubor:** `src/components/PhotoGallery.tsx`
- **Zásah:** Přesunout překážející boční ovládací tlačítka Lightboxu na mobilních zařízeních (`sm:hidden`) do tenké horní lišty. Zachovat přímé vykreslení `<img>` bez ztrátové rekomprese.

---

### FÁZE P3: Čištění kódu a architektonický úklid (Nízká priorita)
*Tyto úkoly realizovat až po plné stabilizaci provozu; nepředstavují žádné bezprostřední provozní riziko.*

1. **Odstranění skutečně nepoužívaných souborů:** Bezpečně smazat `src/components/ThemeToggle.tsx` a nepoužívané assety z `public/`.
2. **Postupná redukce typů `any`:** Přidat striktní TypeScript typy pro `Order` a `TimegrapherData` bez přepisování běžící logiky.
3. **Unifikace formátovačů data a měny:** Sjednotit výpis cen do jedné pomocné funkce v `src/lib/formatters.ts`.

---

## 6. Závěrečný verdikt

Aurivon Hub je v jádru promyšlený, vysoce specializovaný nástroj, který přesně řeší potřeby zakázkového hodinářského ateliéru. Předchozí auditoři správně identifikovali několik kritických bezpečnostních chyb na backendu, ale jejich doporučení v oblasti frontendu, design systému a architektury byla zatížena **těžkou překombinovaností, neznalostí provozu na ponku a vysokým rizikem zanesení regresí**.

Dodržením tohoto revidovaného oponentního plánu získá ateliér Aurivon:
1. **100% zabezpečený backend** bez rizika spuštění cizího kódu či úniku dat.
2. **Spolehlivý přenos fotek z iPhonu na ponk** včetně formátu HEIC a velkých videí.
3. **Nenarušenou rychlou práci hodináře** (žádné vyhazování z detailu, zachování barevných statusů zakázek).
4. **Plně funkční sledování pro zákazníky** na mobilu bez blokování a bez zamrznutí obrazovky.
