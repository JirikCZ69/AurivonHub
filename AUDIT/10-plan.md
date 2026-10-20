# Prioritizovaný Akční Plán Nápravy & Zvelebení (Master Plan)
**Projekt:** Aurivon Atelier — Horology Hub OS  
**Větev:** `audit/aurivon-hub-polish`  
**Datum:** 20. října 2026  
**Schválil:** Lead Engineer & Art Director na základě syntézy auditů 01–06

---

## 1. Exekutivní Syntéza & Vyřešení Konfliktů

Tento plán sjednocuje zjištění všech 5 specializovaných auditorů a zapracovává kritickou oponenturu (Critic Agent, `AUDIT/06-critic.md`). 

### Vyřešené konflikty a zamítnuté nebezpečné návrhy:
1. **Zamítnuto vynucení `next/image` v makro Lightboxu:** Pro 400% digitální makro zoom kalibrů a číselníků musí zůstat zachován nativní přístup k plnému rozlišení fotografií (`<img>` s `object-contain`). V přehledových miniaturách a tabulkách bude optimalizace provedena bez vlivu na makro detail.
2. **Zamítnuta náhrada kompaktního stavového selectu za generický `Select.tsx`:** V tabulkách `/orders` a `/dashboard` musí zůstat zachován vycentrovaný barevný status badge (zelená *Hotovo*, modrá *Opravuje se*, růžová *Čeká na díly*, fialová *Na prodej*) s pevnou šířkou 96–112 px. Náhrada za šedý formulářový select by ořízla text a zničila okamžitou vizuální orientaci na ponku.
3. **Zamítnuto plošné uzamčení API cookie middlewarem:** Automatické stroje (Timegrapher na portu 8301, lokální Python video střižna, klientský portál) nesmí být odříznuty.
4. **Ochrana integrity dat v Zod schématu:** Odstranění `.passthrough()` v `OrderUpdateSchema` je podmíněno **současným explicitním doplněním všech polí vstupního auditu a příslušenství** (`audit_vlasecnice`, `audit_vrypy`, `prisl_tah`, `serial_number`, atd.), aby nedošlo k tichému smazání hodnot zadaných hodinářem.

---

## 2. Přehled Implementačních Dávek (Batches)

```mermaid
flowchart TD
    B1["DÁVKA 1: Bezpečnostní záplaty & kritická oprava toků (P0)"] --> B2["DÁVKA 2: Provozní spolehlivost dílny & mobilní zobrazení (P1)"]
    B2 --> B3["DÁVKA 3: Haute Horlogerie Design Tokens & Sjednocení UI (P2)"]
    B3 --> B4["DÁVKA 4: Čištění kódu, typy & finální verifikace (P3)"]
```

---

### DÁVKA 1: Bezpečnostní záplaty & kritická oprava toků (P0)
*Cíl: Okamžitá eliminace bezpečnostních děr a zprovoznění poškozených uživatelských toků. Nulové riziko regrese.*

1. **Zabezpečení Media Renderu proti OS Command Injection:**
   - **Soubor:** `src/app/api/media/render/route.ts:36-42`
   - **Oprava:** Nahradit `exec` za bezpečné spuštění s polem argumentů (bez shell interpretace parametrů `caseMaterial` a `slug`).
2. **Zabezpečení Video Streamingu proti Path Traversal:**
   - **Soubor:** `src/app/api/media/video/route.ts:13-26`
   - **Oprava:** Odstranit libovolný parametr `?path=`, striktně navázat na ID existujícího `MarketingAsset` a omezit cesty pouze na `C:\Aurivon\Workspace`.
3. **Automatické generování `trackingToken` při založení zakázky:**
   - **Soubor:** `src/app/api/orders/route.ts:52-103`
   - **Oprava:** Doplnit `trackingToken: crypto.randomBytes(8).toString('hex')` do `prisma.zakazka.create`. Vygenerovat tokeny pro existující zakázky s `null`.
4. **Odblokování a oprava rolování na klientském portálu `/track/[token]`:**
   - **Soubory:** `src/components/OrientationGuard.tsx`, `src/app/track/[token]/page.tsx`
   - **Oprava:** Vyjmout `/track/*` z blokování orientace (`OrientationGuard`), přidat rolovatelný kontejner `fixed inset-0 overflow-y-auto touch-pan-y`.
5. **Oprava uložení zakázky (Konec vyhazování z ponku):**
   - **Soubor:** `src/app/(dashboard)/orders/[id]/page.tsx:219-225`
   - **Oprava:** Odstranit `router.push('/orders')`, zachovat hodináře v detailu a zobrazit vizuální potvrzení o uložení.
6. **Synchronizace Zod schématu `OrderUpdateSchema`:**
   - **Soubor:** `src/lib/zodSchemas.ts:9-41`
   - **Oprava:** Doplnit všechna chybějící pole auditu, příslušenství, timegrapheru a specifikací do schématu, odstranit neexistující pole `zaloha`, `prijato_datum`.
7. **Oprava spouštěče automatických Reels (FSM State Mismatch):**
   - **Soubor:** `src/lib/orderEvents.ts:79`
   - **Oprava:** Změnit podmínku triggeru z `'Servis'` na `'Opravuje se'`, aby se automatická tvorba videí skutečně spouštěla.
8. **Zabezpečení servisního protokolu proti Stored XSS:**
   - **Soubor:** `src/app/api/orders/[id]/protocol/route.ts`
   - **Oprava:** Ošetřit uživatelská data funkcí `escapeHtml()` a odstranit hardcoded model Seiko 5626.

---

### DÁVKA 2: Provozní spolehlivost dílny & mobilní zobrazení (P1)
*Cíl: Spolehlivý chod dílny na iPhonu i PC bez závislosti na externích CDN.*

1. **Nezávislost protokolu na internetu (Offline tisk):**
   - **Soubor:** `src/app/api/orders/[id]/protocol/route.ts`
   - **Oprava:** Nahradit externí CDN skript `cdn.tailwindcss.com` plnohodnotným vloženým `<style>` blokem. Zrušit automatický popup `window.print()` při načtení.
2. **Tlačítko tisku protokolu přímo v detailu zakázky:**
   - **Soubor:** `src/app/(dashboard)/orders/[id]/page.tsx`
   - **Oprava:** Přidat luxusní tlačítko „Protokol zakázky“ s ikonou tiskárny vedle tlačítka Uložit.
3. **Kontextové nahrávání z mobilu (`/drop?orderId=X`):**
   - **Soubory:** `src/app/(dashboard)/drop/page.tsx`, `src/app/(dashboard)/orders/[id]/page.tsx`
   - **Oprava:** Načítat ID zakázky z URL parametru v `/drop`, v detailu zakázky přidat tlačítko pro rychlé otevření nahrávání daných hodinek.
4. **Odstranění ořezu na mobilu na výšku (DashboardShell):**
   - **Soubor:** `src/components/DashboardShell.tsx`
   - **Oprava:** Boční 3.25rem bezely aplikovat pouze v režimu landscape nebo na tabletech, nikoliv na výšku na telefonu (kde braly 104 px z šířky).
5. **Horologická terminologie a textová čistota:**
   - **Oprava:** Sjednotit výrazy: *„ciferník“* &rarr; **„číselník“**, *„strojek“* &rarr; **„kalibr“**, *„Karty / Papíry“* &rarr; **„Dokumentace / Certifikát“**.

---

### DÁVKA 3: Haute Horlogerie Design Tokens & Sjednocení UI (P2)
*Cíl: Pozvednout vizuální dojem na úroveň švýcarského hodinářského domu bez destrukce existujících layoutů.*

1. **Haute Horlogerie Tokeny v `globals.css`:**
   - Základní safírové pozadí: `#070b14` / `#0a0f1d`.
   - 1px ocelové rámečky (Hairline Bezel Rails) s jemným kontrastem.
   - Decentní akcenty tepelně modřené oceli (`#2563eb`) a 18K hodinářského zlata (`#d4af37`).
   - Zachování nulových zaoblení (`--radius-*: 0px`) s mikrozkosením (anglage).
2. **Knihovna sdílených UI komponent (`src/components/ui/`):**
   - Vytvoření / aktualizace `Button.tsx` (sjednocené výšky: `h-7`, `h-8`, `h-9` s přesnými fonty a paddingy).
   - Vytvoření `StatusBadge.tsx` (centrální správa barev a stylů stavů pro tabulky i karty).
   - Odstranění konfliktního paddingu v `Card.tsx`.
   - Vytvoření sdílené utility `src/lib/formatters.ts` pro formátování měny (`1 500 Kč`), času a odchylek Timegrapheru (`+2.4 s/d`).
3. **Oprava React 19 `set-state-in-effect` chyb:**
   - Odstranění synchronního `setState` v `useEffect` v `inventory/page.tsx`, `media/page.tsx`, `TopNav.tsx` a `ThemeToggle.tsx`.

---

### DÁVKA 4: Čištění kódu, typy & finální verifikace (P3)
*Cíl: Čistý repozitář bez mrtvého kódu, nulový počet ESLint chyb a stoprocentní stabilita.*

1. **Vytvoření doménových typů `src/types/domain.ts`:**
   - Typy pro `Order`, `Customer`, `Part`, `Photo`, `TimegrapherData`, `MarketingAsset`.
   - Náhrada typů `any` v klíčových stránkách a API routách.
2. **Odstranění mrtvého kódu:**
   - Smazat nepoužívané soubory `src/components/ThemeToggle.tsx`, `public/inventory.js.bak`, `public/inventory.json.bak`.
   - Vyčistit nepoužívané importy ikon.
3. **Chybové stránky:**
   - Vytvořit stylovou ateliérovou 404 stránku `src/app/not-found.tsx` a error boundary `src/app/error.tsx`.
4. **Verifikace celého systému:**
   - `npx tsc --noEmit` &rarr; 0 chyb.
   - `npm run build` &rarr; 100% úspěšný produkční build.
   - `npx eslint src/` &rarr; dramatické snížení / eliminace výchozích 124 problémů.
   - Otestování běhu v prohlížeči (HTTP 200 pro všechny stránky).
