# Audit Kvality Kódu, Architektury a Typové Bezpečnosti
**Projekt:** Aurivon Atelier – Aurivon Hub (`C:\Aurivon\Aurivon Hub`)  
**Datum auditu:** 20. října 2026  
**Auditor:** Code Quality & Architecture Auditor (Subagent)  
**Rozsah:** `src/`, `public/`, `prisma/schema.prisma`, `package.json`, konfigurace (`tsconfig.json`, `next.config.ts`, `eslint.config.mjs`)  
**Větev:** `audit/aurivon-hub-polish`  

---

## Exekutivní Shrnutí

Statická analýza a hloubková revize zdrojového kódu projektu **Aurivon Hub** odhalila rozsáhlý technický dluh v typové bezpečnosti, reaktivním modelu Reactu 19 a konzistenci doménových entit. 

Při baseline analýze příkazem `npx eslint src/` bylo identifikováno **124 problémů (70 chyb, 54 varování)**. Nejzávažnější nálezy zahrnují:
1. **8 kritických chyb `react-hooks/set-state-in-effect`** způsobujících kaskádové překreslování komponent (cascading renders) a 3 chyby `react-hooks/immutability` v klíčové komponentě fotogalerie (`PhotoGallery.tsx`).
2. **57 výskytů `@typescript-eslint/no-explicit-any`** napříč 28 soubory. Celý klientský state management běží na divokém přetypování bez jakýchkoliv doménových TypeScript rozhraní (`interface Zakazka`, `interface Dil`, `interface Zakaznik`).
3. **Kritická nekonzistence stavového automatu (FSM Discrepancy)** mezi UI (`'Opravuje se'`) a backendovým triggerem marketingových videí (`'Servis'`), v důsledku čehož se **nikdy automaticky negenerují Behind-The-Scenes Reels** při přechodu zakázky do opravy.
4. **Bezpečnostní a architektonické riziko v `public/`**: Synchronizační modul `eshopSync.ts` při každém zápisu vytváří záložní soubory `inventory.js.bak` a `inventory.json.bak` přímo do veřejného adresáře `public/`, čímž je vystavuje nekontrolovanému stažení z internetu.
5. **Zapomenutá systémová pravidla ateliéru (`AURIVON_SYSTEM_RULES`)**: Proměnná obsahující kompletní prompt pro zachování prestižního tónu ateliéru je v `src/lib/llm.ts` definována, ale do volání modelu Ollama nebyla nikdy předána (mrtvý kód).
6. **5 osiřelých komponent a kontextů (Ghost Code)**, včetně kompletního `MobileNavContext.tsx`, `GrowthCommandBar.tsx` a `ThemeToggle.tsx`.

---

## 1. Souhrnná Statistika Nálezů

### 1.1 Rozpad podle ESLint pravidel
| Pravidlo | Typ | Počet výskytů | Počet zasažených souborů | Závažnost |
| :--- | :--- | :---: | :---: | :--- |
| `@typescript-eslint/no-explicit-any` | Error | 57 | 28 | **CRITICAL** |
| `react-hooks/set-state-in-effect` | Error | 8 | 6 | **HIGH** |
| `react-hooks/immutability` | Error | 3 | 1 | **HIGH** |
| `prefer-const` | Error | 2 | 1 | **LOW** |
| `@typescript-eslint/no-unused-vars` | Warning | 52 | 21 | **MEDIUM** |
| `@next/next/no-img-element` | Warning | 2 | 1 | **LOW** |
| **CELKEM** | | **124** | **31 unikátních souborů** | |

### 1.2 Rozpad podle závažnosti
```text
CRITICAL [36 %] : 68 nálezů (57x no-explicit-any v core logice, FSM stavová neshoda, bezpečnostní zápis .bak do public/)
HIGH     [11 %] : 11 nálezů (8x set-state-in-effect, 3x immutability přístup před deklarací)
MEDIUM   [42 %] : 56 nálezů (52x unused vars/ikony, zapomenuté AURIVON_SYSTEM_RULES, nepoužívané balíčky clsx/tailwind-merge)
LOW      [11 %] : 16 nálezů (2x prefer-const, 2x no-img-element, osiřelé defaultní Next.js SVG ikony)
```

---

## 2. Detailní Analýza ESLint & TypeScript Nálezů

### 2.1 Reaktivní kaskády a porušení React pravidel (`react-hooks/set-state-in-effect` & `immutability`)

React 19 a Next.js 16 striktně penalizují synchronní volání `setState` uvnitř těla `useEffect` při montování komponenty. Takové volání nutí React zahodit probíhající render a okamžitě spustit další, což degraduje výkon a způsobuje viditelné problikávání (layout shift).

#### Nalezené výskyty:
| Soubor:Řádek | Kód / Kontext | Závažnost | Dopad a riziko |
| :--- | :--- | :---: | :--- |
| `src/components/ThemeToggle.tsx:10` | `setIsDark(document.documentElement.classList.contains('dark'))` v `useEffect` | **HIGH** | Kaskádový re-render při každém mountu; komponenta je navíc osiřelá. |
| `src/components/TopNav.tsx:12` | `setIsDark(document.documentElement.classList.contains('dark'))` v `useEffect` | **HIGH** | Překreslení horní navigace ihned po SSR hydrataci. |
| `src/app/(dashboard)/inventory/page.tsx:52` | `setMounted(true)` uvnitř `useEffect` | **HIGH** | Zbytečný render celé tabulky skladu před spuštěním `Promise.all` fetchů. |
| `src/app/(dashboard)/media/page.tsx:128` | `setMounted(true)` uvnitř `useEffect` | **HIGH** | Kaskádový render před načtením marketingových assetů. |
| `src/components/GrowthCommandBar.tsx:109` | `setAsset(initialAsset)` v závislosti na `[initialAsset]` | **HIGH** | Duplicitní synchronizace props do vnitřního stavu (anti-pattern). |
| `src/components/PhotoGallery.tsx:46` | `setMounted(true)` uvnitř `useEffect` | **HIGH** | Kaskádový render pro kontrolu klientského portálu. |
| `src/components/PhotoGallery.tsx:67` | `loadPhotos()` voláno uvnitř `useEffect` závislého na `[loadPhotos]` | **HIGH** | Spouští synchronní `setLoading(true)` v callbacku při každé změně reference. |
| `src/components/PhotoGallery.tsx:72` | `setZoom(1); setPan({x:0, y:0})` uvnitř `useEffect` | **HIGH** | Kaskádový render při otevření lightboxu. |
| `src/components/PhotoGallery.tsx:110, 112, 114` | `handleZoomIn()`, `handleZoomOut()`, `handleResetZoom()` volány před deklarací | **HIGH** | Porušení neměnnosti uzávěrů (`react-hooks/immutability`). |

#### Konkrétní návrh refaktoringu:
1. **Nahrazení `setMounted(true)` pomocí `useSyncExternalStore`:**
   Pro detekci klientského běhu (nutného pro `createPortal` v `PhotoGallery` a `inventory/page.tsx`) nepoužívat `useState + useEffect`, ale nativní synchronní hook bez re-renderu:
   ```typescript
   // src/lib/hooks/useHydrated.ts
   import { useSyncExternalStore } from 'react';

   const emptySubscribe = () => () => {};
   export function useHydrated(): boolean {
     return useSyncExternalStore(emptySubscribe, () => true, () => false);
   }
   ```
2. **Oprava `ThemeToggle` a `TopNav` (čtení dark mode):**
   ```typescript
   // Namísto synchronního setState v useEffect:
   const isDark = useSyncExternalStore(
     (onStoreChange) => {
       const observer = new MutationObserver(onStoreChange);
       observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
       return () => observer.disconnect();
     },
     () => document.documentElement.classList.contains('dark'),
     () => true // SSR fallback
   );
   ```
3. **Oprava hoisting v `PhotoGallery.tsx`:**
   Přesunout deklarace obslužných funkcí `handleZoomIn`, `handleZoomOut` a `handleResetZoom` **nad** blok `useEffect` registrující posluchače klávesnice.

---

### 2.2 Epidemie typové ztráty (`@typescript-eslint/no-explicit-any` – 57 chyb ve 28 souborech)

Kód Aurivon Hubu zcela rezignoval na typovou kontrolu v klíčových oblastech správy zakázek, finančních kalkulací a event-driven komunikace. 

#### Přehled výskytů podle modulů:
| Modul / Soubor | Řádky | Použití `any` | Riziko v produkci |
| :--- | :--- | :--- | :--- |
| `src/app/(dashboard)/orders/page.tsx` | L30, L69 | `useState<any[]>([])`, `catch(err: any)` | Ztráta kontroly nad strukturou zakázky v tabulce; chyby při čtení neexistujících polí. |
| `src/app/(dashboard)/orders/[id]/page.tsx` | L47, L224, L244, L269, L499 | `useState<any>(null)`, `order.dily.reduce((acc, d: any))`, `d: any` | Finanční výpočty (marže, celková cena dílů) běží bez typové záruky číselných hodnot. |
| `src/app/(dashboard)/dashboard/page.tsx` | L31, L32, L199, L221 | `stats: any`, `recentOrders: any[]`, `order: any` | Zobrazení KPI tržeb a zisku může tiše selhat na `NaN` nebo `undefined`. |
| `src/app/(dashboard)/inventory/page.tsx` | L8, L9, L25, L92, L108, L128 | `parts: any[]`, `orders: any[]`, `assignModal: { part: any }`, `catch(err: any)` | Přiřazování skladu hodinkám postrádá validaci zbývajícího počtu kusů. |
| `src/app/(dashboard)/market/page.tsx` | L6, L7, L84, L151 | `marketData: any[]`, `alerts: any[]`, `item: any` | Scraped tržní data z Windows Agenta nemají garantovanou strukturu. |
| `src/lib/orderEvents.ts` | L29, L63 | `payload?: any`, `orderDetails?: any` | Auditní trail ukládá nestrukturovaná data; selhání při serializaci. |
| `src/lib/eshopSync.ts` | L59 | `formatPrice(price: any)` | Formátovač cen přijímá libovolný typ; riziko pádu na `price.toString()`. |
| `src/lib/omnichannelDelist.ts` | L38, L58, L91 | `order: any` | Zrušení inzerátů na eBay/Chrono24 spoléhá na netypovaný objekt. |
| `src/lib/llm.ts` | L80 | `catch (err: any)` | Zachytávání chyb Ollama API. |
| `src/lib/startupSweeper.ts` | L88 | `catch (err: any)` | Režijní cleanup úloha. |
| 16x API Routes (`drop/upload`, `media/events`, `orders/[id]/photos`, `social/*`, `system/*`) | různé řádky | `catch (error: any)`, `body: any` | Přenášení `any` do HTTP odpovědí bez sanitizace. |

---

### 2.3 Syntaktické nálezy a optimalizace obrázků

1. **`prefer-const` v `src/app/api/orders/[id]/protocol/route.ts`:**
   - **Řádek 49:** `let measuredPosNames: string[] = [];` je mutováno pouze přes `.push()`, nikde není reasigováno. Má být `const`.
   - **Řádek 305:** `let finalHtml = ...;` není nikdy přepsáno. Má být `const`.
2. **`@next/next/no-img-element` v `src/components/PhotoGallery.tsx`:**
   - **Řádky 287 a 451:** Použití standardního tagu `<img>` pro náhledy a plný lightbox. Pro interní fotky ze složky `public/uploads/` Next.js doporučuje `<Image />` s nastaveným `unoptimized` (pokud jde o lokální soubory), aby nedocházelo k CLS (Cumulative Layout Shift) a zhoršení LCP skóre.

---

## 3. Mrtvý Kód, Osiřelé Komponenty a Bezpečnostní Rizika v `public/`

### 3.1 Mrtvý kód v business logice a nepoužívané proměnné (52 varování)

#### Závažný nález v `src/lib/llm.ts`:
- **Řádek 87:** Je definována rozsáhlá konstanta `AURIVON_SYSTEM_RULES` (detailní brand voice ateliéru, pravidla pro Instagram, eBay, Chrono24, zákaz klišé, vykání).
- **Problém:** Na řádku 149 funkce `generateWatchListings` volá `queryOllama` pouze s generickým fallbackem:
  ```typescript
  systemPrompt: 'Jsi hodinářský copywriter ateliéru Aurivon. Píšeš stručně, odborně, kultivovaně a bez klišé.'
  ```
  Kompletní pravidla ateliéru **nejsou do LLM vůbec předána**!
- **Dopad:** Generované inzeráty nerespektují definovaný tón komunikace.

#### Nepoužívané importy ikon a stavů:
- **`src/app/(dashboard)/media/page.tsx`:** Nepoužívané ikony `Play`, `Pause`, `ChevronRight`, `Send`, `Sliders` (řádky 7–8) a celá komponenta `InstagramIcon` (řádek 12).
- **`src/app/(dashboard)/dashboard/page.tsx`:** Nepoužitá ikona `ShieldCheck` (řádek 4), nepoužitý error parameter `e` (řádek 50).
- **`src/app/(dashboard)/orders/[id]/page.tsx`:** Nepoužité ikony `ShieldCheck`, `User` (řádek 7), nepoužitý state `copiedLink`, `setCopiedLink` (řádek 53), nepoužitý parametr `e` (řádek 158), nepoužitý parametr `_` (řádek 942).
- **`src/app/track/[token]/page.tsx`:** Nepoužité ikony `Link`, `CheckCircle2`, `Clock`, `Wrench` (řádky 4–5).
- **`src/components/AIListingGenerator.tsx`:** Nepoužitý `useEffect`, `LinkIcon`, props `brand`, `model`, state `saveSuccess`.
- **`src/app/api/orders/[id]/route.ts:43`:** Destrukturované proměnné `_id`, `vytvoreno`, `upraveno`, `zakaznik`, `fotky`, `dily` z `rawBody` jsou označeny jako unused vars, protože destrukce bez použití není v ESLint ignorována.

---

### 3.2 Osiřelé komponenty a kontexty (Ghost Code)

Následující soubory v projektu existují, ale **nejsou importovány v žádné aktivní stránce ani layoutu**:

| Soubor | Účel komponenty | Stav v projektu | Doporučení |
| :--- | :--- | :--- | :--- |
| `src/components/ThemeToggle.tsx` | Přepínač témat | **Zcela osiřelé**. `TopNav.tsx` má svou vlastní implementaci přepínání témat přímo v sobě. | Odstranit nebo konsolidovat do `ThemeToggle` a použít v `TopNav`. |
| `src/components/GrowthCommandBar.tsx` | Klávesová lišta a rychlé akce | **Zcela osiřelé**. Nikde se nerendruje, obsahuje 4 vlastní ESLint chyby. | Dokončit integraci do `DashboardShell` nebo smazat. |
| `src/components/MobileNavContext.tsx` | React Context pro mobilní menu | **Zcela osiřelé**. `MobileNavProvider` není nikde obalen, `useMobileNav` se nikde nevolá. | Odstranit nebo integrovat do navigace. |
| `src/components/ui/Badge.tsx` | UI primitivum Badge | **Nikdy neimportováno**. Všechny stránky píší vlastní inline `<span>` třídy. | Začít používat v `orders` a `dashboard` pro sjednocení status badges. |
| `src/components/ui/Input.tsx` | UI primitivum Input | **Nikdy neimportováno**. Všechny formuláře používají nativní `<input>` s copy-pasted Tailwind třídami. | Použít ve formulářích nebo smazat. |

---

### 3.3 Bezpečnostní a architektonické riziko v `public/`

V souboru `src/lib/eshopSync.ts` probíhá atomický zápis souborů `inventory.js` a `inventory.json`.
Implementace na řádcích 14 a 22:
```typescript
const backupPath = `${targetPath}.bak`;
if (fsSync.existsSync(targetPath)) {
  await fs.copyFile(targetPath, backupPath);
}
```
Při volání s cestou `targetPath = path.join(process.cwd(), 'public', 'inventory.json')` vzniká:
- `public/inventory.json.bak`
- `public/inventory.js.bak`

#### Identifikovaná rizika:
1. **Nekontrolovaný únik dat:** Protože soubory leží v `public/`, Next.js je servíruje staticky na URL `/inventory.json.bak` a `/inventory.js.bak`. Jakýkoliv anonymní návštěvník může stáhnout nefiltrovaná data o cenách a historii.
2. **Zanechávání dočasných souborů:** Pokud proces spadne během zápisu `targetPath.tmp.${Date.now()}`, v `public/` zůstávají sirotčí dočasné soubory, které se nikdy nečistí.
3. **Zbytečné výchozí šablony Vercel/Next.js v `public/`:**
   V adresáři `public/` se stále nacházejí soubory vytvořené iniciálním `create-next-app`:
   - `file.svg` (391 B)
   - `globe.svg` (1 035 B)
   - `next.svg` (1 375 B)
   - `vercel.svg` (128 B)
   - `window.svg` (385 B)
   Tyto soubory nenesou žádný vztah k ateliéru Aurivon a zbytečně zvětšují build artefakt.

---

## 4. Duplikace Kódu a Křehké Vzory (Fragile Patterns)

### 4.1 Chaos ve formátování měny a data

V projektu neexistuje centrální formátovací vrstva. Formátování částek v českých korunách je naimplementováno na **8 různých místech různými způsoby**:

```text
1. dashboard/page.tsx:      stats?.monthlyProfit?.toLocaleString('cs-CZ') || 0} Kč
2. inventory/page.tsx:      Number(part.nakupni_cena).toLocaleString('cs-CZ')} Kč
3. market/page.tsx:         new Intl.NumberFormat('cs-CZ').format(delta)} Kč
4. orders/[id]/page.tsx:    partsCost.toLocaleString()} Kč        <-- Bez specifikace locale!
5. orders/[id]/page.tsx:    netProfit.toLocaleString()} Kč        <-- Bez specifikace locale!
6. orders/[id]/page.tsx:    d.cena_kus_zapoctena * d.mnozstvi} Kč <-- Bez mezer (např. 15000 Kč)!
7. eshopSync.ts:            price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") <-- Vlastní regex!
8. export-fakta/route.ts:   Math.round(order.cena_odhad)} Kč      <-- Bez oddělovače tisíců!
```

Obdobně datum:
- `new Date().toLocaleDateString('cs-CZ')`
- `new Date().toLocaleString('cs-CZ', { day: 'numeric', ... })`
- Ruční posuny přes `toISOString().slice(0, 16)` v `media/page.tsx` s odečtem `getTimezoneOffset`.

#### Návrh nápravy:
Vytvořit `src/lib/formatters.ts`:
```typescript
const czkFormatter = new Intl.NumberFormat('cs-CZ', {
  style: 'currency',
  currency: 'CZK',
  maximumFractionDigits: 0,
});

export function formatCZK(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return '0 Kč';
  return czkFormatter.format(amount);
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(date));
}
```

---

### 4.2 Nekonzistentní názvosloví a jazykový hybrid (Čeština vs Angličtina)

Projekt trpí smíšenou terminologií napříč celým zásobníkem:
1. **Prisma Modely:**
   - Česky: `Uzivatel`, `Zakaznik`, `Zakazka`, `Fotka`, `Dil`, `ZakazkaDil`, `WebObsah`
   - Anglicky: `MarketData`, `MarketAlert`, `OrderEvent`, `MarketingAsset`, `SocialIntegrationConfig`
2. **Atributy v modelu `Zakazka`:**
   - Hadí notace (snake_case) česky: `typ_zakazky`, `chybejici_dily`, `cena_odhad`, `prijato_kdy`, `eshop_popis_cs`
   - Velbloudí notace (camelCase) anglicky: `aiListingText`, `listingStatus`, `ebayItemId`, `chrono24Id`, `instagramUrl`, `lastGeneratedAt`, `trackingToken`
   - Hadí notace anglicky: `serial_number`
3. **Model `MarketingAsset`:**
   - Míchání češtiny a angličtiny v jednom modelu: `faze`, `typ`, `stav`, `video_cesta`, `thumbnail_cesta` (hybrid!), `hook_index`, `kandidati_json`, `titulek`, `meta_media_id`, `ig_post_id`, `metriky_json`, `chyba_zprava`.

---

### 4.3 Kritická neshoda stavového automatu (FSM Discrepancy)

V souboru `src/lib/orderEvents.ts` je definována reakce na změnu stavu zakázky pro automatické zařazení do marketingové fronty:
```typescript
// src/lib/orderEvents.ts:79
if (newState === 'Servis') {
  // Zařadí video ze servisu do fronty
  await prisma.marketingAsset.create({
    data: { faze: 'SERVIS', typ: 'REEL', ... }
  });
}
```
**Avšak v celém UI (`src/app/(dashboard)/orders/page.tsx` a `orders/[id]/page.tsx`) se stav nazývá `'Opravuje se'`!**
```typescript
// src/app/(dashboard)/orders/page.tsx:204
<option value="Opravuje se">Opravuje se</option>
```
Hodnota `'Servis'` se z UI **nikdy neodešle**. Tím pádem je automatický trigger pro Behind-The-Scenes reels trvale nefunkční.

Další neshody stavů:
- `'Prodano'` (bez diakritiky v databázi / selectu) vs `'Prodáno'` (v UI zobrazení). V `orders/page.tsx` se to obchází hackem: `order.stav?.replace('Prodáno', 'Prodano')`.
- `'Hotovo'` vs `'Dokončeno'`: v `orders/[id]/route.ts:100` je podmínka `if (data.stav === 'Hotovo' || data.stav === 'Dokončeno')`.

---

### 4.4 Rozpor mezi Zod schématem (`OrderUpdateSchema`) a Prisma modelem

V `src/lib/zodSchemas.ts` definuje `OrderUpdateSchema` pole, která v Prisma modelu `Zakazka` **vůbec neexistují**:
- `zaloha: z.number().nullable().optional()`
- `prijato_datum: z.string().or(z.date()).nullable().optional()` (v Prisma je `prijato_kdy`)
- `dokonceno_datum: z.string().or(z.date()).nullable().optional()` (v Prisma je `dokonceno_kdy`)
- `predano_datum: z.string().or(z.date()).nullable().optional()` (v Prisma neexistuje)

V `src/app/api/orders/[id]/route.ts` se tato pole na řádcích 69–71 konvertují na `new Date()`, ale protože schéma používá `.passthrough()`, pokud by klient poslal `zaloha`, Prisma by při přímém volání `prisma.zakazka.update({ data })` vyhodila výjimku o neznámém sloupci v SQLite.

---

### 4.5 Nestrukturované ukládání dat (Stringified JSON & Comma Strings)

1. **`chybejici_dily`:** Ukládáno v zakázce jako `dilyList.join(', ')`. Nelze efektivně fulltextově vyhledávat ani párovat se skladem dílů.
2. **`timegrapher_in` a `timegrapher_out`:** Ukládáno jako surový `String?` obsahující serializovaný JSON. Chybí kontrola typů v databázi, parsing se provádí ad-hoc v `protocol/route.ts` a `orders/[id]/page.tsx` s rizikem pádu `JSON.parse`.
3. **`OrderEvent.payload`, `MarketingAsset.kandidati_json`, `MarketingAsset.metriky_json`:** Všechna tato pole jsou v SQLite netypované textové řetězce.

---

### 4.6 Duplikace stylů komponent (`getStatusBadgeStyle`)

Funkce `getStatusBadgeStyle(stav: string | null | undefined)` o 22 řádcích je **zcela identicky zduplikována**:
- `src/app/(dashboard)/dashboard/page.tsx:6–27`
- `src/app/(dashboard)/orders/page.tsx:6–27`

Změna barvy nebo přidání nového stavu zakázky vyžaduje ruční úpravu na dvou místech současně.

---

## 5. Chybějící TypeScript Rozhraní (Doménový Model)

V celém projektu chybí soubor `src/types/domain.ts`. Pro odstranění všech 57 chyb `@typescript-eslint/no-explicit-any` je nezbytné zavést následující kanonická rozhraní:

```typescript
// src/types/domain.ts

export type AtelierStav = 
  | 'Přijato'
  | 'Diagnostika'
  | 'Opravuje se'
  | 'Čeká na díly'
  | 'Seřizování'
  | 'Hotovo'
  | 'Na prodej'
  | 'Prodáno';

export interface TimegrapherMeasurement {
  d?: string | number; // rate (odchylka v s/d)
  a?: string | number; // amplitude (amplituda ve stupních)
  b?: string | number; // beat error (v ms)
}

export type TimegrapherPositions = Record<'CH' | 'CB' | '9U' | '6U' | '3U' | '12U' | string, TimegrapherMeasurement>;

export interface Zakaznik {
  id: number;
  jmeno: string;
  email: string | null;
  telefon: string | null;
  ig_handle: string | null;
  poznamka: string | null;
}

export interface Dil {
  id: number;
  nazev: string;
  kategorie: string | null;
  lokace: string | null;
  kompatibilita: string | null;
  skladem: number;
  min_limit: number;
  nakupni_cena: number | null;
  prodejni_cena: number | null;
}

export interface ZakazkaDil {
  id: number;
  zakazka_id: number;
  dil_id: number;
  mnozstvi: number;
  cena_kus_zapoctena: number | null;
  dil?: Dil;
}

export interface Fotka {
  id: number;
  zakazka_id: number;
  url_cesta: string;
  typ: string | null;
  orderIndex: number;
  nahrazeno_kdy: string | Date;
}

export interface Zakazka {
  id: number;
  typ_zakazky: string;
  chybejici_dily: string | null;
  zakaznik_id: number;
  zakaznik?: Zakaznik;
  znacka: string;
  model: string | null;
  stav: AtelierStav | string;
  diagnostika: string | null;
  cena_odhad: number | null;
  cena_prace: number | null;
  naklady_ostatni: number | null;
  kalibr: string | null;
  material_pouzdra: string | null;
  serial_number: string | null;
  prijato_kdy: string | Date;
  deadline: string | Date | null;
  dokonceno_kdy: string | Date | null;
  timegrapher_in: string | null;
  timegrapher_out: string | null;
  eshop_publikovano: boolean;
  eshop_publikovano_kdy: string | Date | null;
  eshop_vybrane: boolean;
  eshop_popis_cs: string | null;
  eshop_popis_en: string | null;
  eshop_cifernik_cs: string | null;
  eshop_velikost: string | null;
  eshop_kondice_cs: string | null;
  aiListingText: string | null;
  listingStatus: string;
  ebayItemId: string | null;
  chrono24Id: string | null;
  instagramUrl: string | null;
  dily?: ZakazkaDil[];
  fotky?: Fotka[];
}

export interface MarketingAsset {
  id: number;
  zakazka_id: number;
  faze: 'PRIJEM' | 'SERVIS' | 'HOTOVO' | 'FLIP';
  typ: 'REEL' | 'STORY' | 'CAROUSEL' | 'LISTING' | 'CERTIFICATE';
  stav: 'PENDING' | 'PROCESSING' | 'READY_FOR_REVIEW' | 'APPROVED' | 'REJECTED' | 'PUBLISHED' | 'FAILED';
  video_cesta: string | null;
  thumbnail_cesta: string | null;
  hook_index: number;
  kandidati_json: string | null;
  titulek: string | null;
  hashtagy: string | null;
  ig_post_id: string | null;
  permalink: string | null;
  vytvoreno_kdy: string | Date;
  schvaleno_kdy: string | Date | null;
  publikovano_kdy: string | Date | null;
  zakazka?: Zakazka;
}
```

---

## 6. Závislosti a Konfigurace

### 6.1 `package.json` – Audit závislostí

1. **Osiřelé balíčky v `dependencies`:**
   - `"clsx": "^2.1.1"` – Není importován v žádném souboru v `src/`.
   - `"tailwind-merge": "^3.7.0"` – Není importován v žádném souboru v `src/`.
   - *Doporučení:* Buď vytvořit standardní pomocnou funkci `cn(...inputs)` v `src/lib/utils.ts` a začít ji využívat pro bezpečné spojování tříd Tailwindu, nebo oba balíčky odinstalovat.
2. **Osiřelé balíčky v `devDependencies`:**
   - `"tsx": "^4.23.15"` – Není použit v žádném npm skriptu ani helperu.
3. **Zranitelnosti (`npm audit`):**
   - Nalezeno **8 High severity vulnerabilit**:
     - `braces` vulnerable to stack-exhaustion denial of service (přes micromatch -> fast-glob -> @next/eslint-plugin-next).
     - `deepmerge-ts` <8.0.0 stack exhaustion při slučování rekurzivních objektů (přes @prisma/config v prisma CLI).
4. **Zastaralé závislosti (`npm outdated`):**
   - `@prisma/client` & `prisma`: nainstalováno `6.19.3`, k dispozici `7.10.1` (major update vyžadující ověření sqlite schématu).
   - `lucide-react`: nainstalováno `1.52.0`, k dispozici `1.60.0`.
   - `eslint`: nainstalováno `9.39.5`, k dispozici `10.13.0`.
   - `@types/node`: nainstalováno `20.19.43`, k dispozici `26.6.5`.

---

### 6.2 Konfigurační soubory

#### `tsconfig.json`:
- **Současný stav:** `"target": "ES2017"`.
- **Problém:** Pro moderní Node.js v22 a Next.js 16 je ES2017 zbytečně zastaralý target (chybí optimalizace pro moderní syntaxi, top-level await atd.). Doporučeno zvednout na `"target": "ES2022"`.
- **Chybějící bezpečnostní přepínače:**
  - `"noUncheckedIndexedAccess": true` – chybí (pole a záznamy mohou vracet `undefined`, TypeScript to v současné konfiguraci ignoruje).
  - `"forceConsistentCasingInFileNames": true` – není explicitně uvedeno (riziko chyb mezi Windows NTFS a Linux Vercel souborovým systémem).

#### `eslint.config.mjs`:
- **Současný stav:** Používá flat config s `nextVitals` a `nextTs`.
- **Problém:** Chybí konfigurace pro ignorování proměnných s podtržítkem (`_` a `_id`), což generuje falešně pozitivní varování `@typescript-eslint/no-unused-vars` při destrukturalizaci a callbackách:
  ```javascript
  // Doporučené doplnění do eslint.config.mjs:
  rules: {
    '@typescript-eslint/no-unused-vars': ['warn', { 
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_'
    }],
    '@typescript-eslint/no-explicit-any': 'error',
  }
  ```

#### `next.config.ts`:
- Konfigurace obsahuje experimentální `turbopack.rules` pro `@tailwindcss/turbopack` a explicitní `allowedDevOrigins` pro lokální síť a Tailscale. Konfigurace je funkční, ale měla by být chráněna před nevalidními hlavičkami na produkci.

---

## 7. Doporučený Plán Nápravy (Action Plan)

### Fáze 1: Okamžité opravy stability & bezpečnosti (P0 – Hotfix)
1. **Oprava FSM stavové neshody:** V `src/lib/orderEvents.ts:79` změnit podmínku na `if (newState === 'Opravuje se' || newState === 'Servis')`, aby se obnovilo automatické generování BTS Reels.
2. **Bezpečnostní oprava `eshopSync.ts`:** Přesunout zálohy `.bak` mimo adresář `public/` (např. do `storage/backups/`), aby nebyly veřejně stažitelné přes webový server.
3. **Oprava `AURIVON_SYSTEM_RULES` v `src/lib/llm.ts`:** Předat konstantu do parametru `systemPrompt` při volání Ollama.
4. **Oprava `PhotoGallery.tsx`:** Přesunout deklarace zoomovacích funkcí před `useEffect`, aby se odstranily 3 chyby `react-hooks/immutability`.

### Fáze 2: Typová konsolidace & Zavedení doménového modelu (P1)
1. Vytvořit soubor `src/types/domain.ts` s typy `Zakazka`, `Dil`, `Zakaznik`, `Fotka`, `TimegrapherPositions` a `MarketingAsset`.
2. Nahradit všech 57 výskytů `any` v `orders/page.tsx`, `orders/[id]/page.tsx`, `dashboard/page.tsx`, `inventory/page.tsx` a `market/page.tsx`.
3. Vytvořit hook `useHydrated()` v `src/lib/hooks/useHydrated.ts` a odstranit `setMounted(true)` z `inventory/page.tsx`, `media/page.tsx` a `PhotoGallery.tsx`.

### Fáze 3: Eliminace duplicit & Mrtvého kódu (P2)
1. Vytvořit `src/lib/formatters.ts` a sjednotit veškeré formátování měny (`formatCZK`) a data (`formatDate`).
2. Centralizovat funkci `getStatusBadgeStyle` do `src/components/ui/Badge.tsx` a odstranit duplikaci z `dashboard/page.tsx` a `orders/page.tsx`.
3. Smazat osiřelé komponenty `ThemeToggle.tsx` (nebo do ní převést kód z `TopNav`), `MobileNavContext.tsx` a nepoužívané SVG soubory v `public/`.
4. Vytvořit `src/lib/utils.ts` s funkcí `cn()` a zapojit `clsx` + `tailwind-merge`, nebo je odebrat z `package.json`.

### Fáze 4: Konfigurace & CI Zabezpečení (P3)
1. Aktualizovat `eslint.config.mjs` o pravidlo `varsIgnorePattern: '^_'`.
2. Zvednout target v `tsconfig.json` na `ES2022` a zapnout `forceConsistentCasingInFileNames`.
3. Vyřešit auditní zranitelnosti balíčků pomocí `npm audit fix`.
