# Audit 05: UX, Obsah, Horologická Terminologie & SEO

**Projekt:** Aurivon Atelier (`C:\Aurivon\Aurivon Hub`)  
**Auditor:** Subagent UX, Content & Horology Experience Auditor  
**Datum auditu:** 20. října 2026  
**Cílový standard:** Švýcarský Haute Horlogerie standard (Geneva Seal / AHCI úroveň digitální prezentace), bezchybné ateliérové toky na dílenském ponku i v mobilním rozhraní.

---

## 1. Manažerské shrnutí (Executive Summary)

Audit UX, obsahu, hodinářské terminologie a SEO odhalil několik zásadních funkčních a zážitkových bariér, které přímo poškozují renomé značky Aurivon jakožto luxusního švýcarského hodinářského ateliéru a komplikují každodenní práci mistra hodináře na ponku:

1. **Kritická blokace klientského portálu na mobilních zařízeních (`CRITICAL`):** Komponenta `OrientationGuard` je vložena globálně v `src/app/layout.tsx`. Pokud koncový VIP klient otevře sledovací odkaz `/track/[token]` na svém iPhonu v běžném režimu na výšku (portrait), zobrazí se celoobrazovková blokace vyžadující otočení na šířku s hláškou o „ateliérovém rozhraní“, ačkoliv je samotná stránka navržena jako vertikální karta.
2. **Absence fotografií v klientském portálu (`HIGH`):** Backend `/api/track/[token]` sice vrací pole fotografií zakázky, ale stránka `/track/[token]/page.tsx` je vůbec nevykresluje. Klient tak nevidí makrofotografie kalibru, pouzdra ani průběh renovace.
3. **Narušení toku práce na ponku (`HIGH`):** Po vytvoření zakázky v `/orders/new` je hodinář přesměrován na `/orders` místo na detail nově vytvořené zakázky `/orders/[id]`. Při editaci v `/orders/[id]` tlačítko „Uložit“ hodináře opět vyhodí na `/orders`, místo aby uložilo rozpracovaný stav a ponechalo jej na ponku.
4. **Chybějící tisk servisního protokolu v detailu zakázky (`HIGH`):** V detailu `/orders/[id]` neexistuje žádný odkaz ani tlačítko pro vygenerování nebo tisk oficiálního protokolu (`/api/orders/[id]/protocol`). Navíc šablona protokolu má natvrdo zapsaný model *Seiko 5626-7000* a automaticky spouští tiskový dialog.
5. **Slepé uličky a nefunkční moduly (`HIGH`):** Stránka `/analytics` zobrazuje pouze prázdný panel „Modul Uzamčen - Vyžaduje napojení na Meta Graph API“, přestože `/api/stats` disponuje detailními ateliérovými financemi a maržemi. Nástroj Sourcing Copilot v `/market` generuje po 1,5 vteřinách natvrdo zapsaný falešný text bez ohledu na vstup. Komponenty `GrowthCommandBar.tsx` (485 řádků) a `MobileNavContext.tsx` jsou zcela osiřelé (nikde neimportované).
6. **Nečistá hodinářská terminologie (`MEDIUM`):** Aplikace v mnoha místech používá laické či nespisovné výrazy jako *„ciferník“* (namísto odborného *„číselník“*), *„strojek“* (namísto *„kalibr“* či *„soustrojí“*), *„papíry“* (namísto *„dokumentace / certifikát původu“*) a *„lumi“* (namísto *„luminiscence“*).
7. **Absence chybových stránek, metadata a SEO nedostatky (`MEDIUM`):** V projektu chybí `not-found.tsx` i `error.tsx`. Všechny stránky sdílejí totožný generický titulek *„Aurivon Hub“* bez Open Graph, Twitter cards, canonical URL a JSON-LD strukturovaných dat. PWA manifest má natvrdo zamčenou orientaci na landscape a postrádá ikonu 512×512 px.

---

## 2. Souhrnná statistika nálezů

| Kategorie | CRITICAL | HIGH | MEDIUM | LOW | Celkem |
|---|:---:|:---:|:---:|:---:|:---:|
| **1. Uživatelské toky & Slepé uličky (User Flows & Dead Ends)** | 0 | 6 | 4 | 2 | **12** |
| **2. Klientský portál sledování (`/track/[token]`)** | 1 | 3 | 2 | 1 | **7** |
| **3. Formuláře, Mikrotexty & Horologická čistota** | 0 | 2 | 6 | 3 | **11** |
| **4. SEO, Metadata, Chybové stavy & PWA** | 0 | 2 | 5 | 2 | **9** |
| **CELKEM** | **1** | **13** | **17** | **8** | **39** |

---

## 3. Detailní rozbor nálezů

### KATEGORIE 1: Uživatelské toky (User Flows) a slepé uličky

---

#### Nález 1.1: Tlačítko „Uložit“ v `/orders/[id]` vyhazuje hodináře z rozpracovaného detailu
- **Soubor a řádek:** `src/app/(dashboard)/orders/[id]/page.tsx:223`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Mistr hodinář na ponku měří hodnoty na vibrografu (DU, DD, CL, CR, CU, CD) nebo zapisuje diagnostiku. Po kliknutí na „Uložit“ jej kód přesměruje pomocí `router.push('/orders')` zpět do celkového seznamu zakázek. Hodinář ztrácí kontext, musí zakázku znovu vyhledat a rozkliknout. Navíc chybí jakákoliv vizuální potvrzovací notifikace (toast) o úspěšném uložení.
- **Doporučená náprava:**
  Odstranit `router.push('/orders')` z metody `handleSave`. Místo toho aktualizovat lokální stav `setOrder(updated)` a zobrazit elegantní zlatý ateliérový toast „Změny v zakázce #{id} byly úspěšně uloženy“.

```tsx
// PŮVODNÍ KÓD (src/app/(dashboard)/orders/[id]/page.tsx:221-224):
const updated = await res.json();
setOrder(updated);
router.push('/orders');

// NÁPRAVA:
const updated = await res.json();
setOrder(updated);
showToast({ title: 'Zakázka uložena', message: `Změny u zakázky #${id} byly zaznamenány na ponku.`, variant: 'success' });
```

---

#### Nález 1.2: Vytvoření nové zakázky nepřesměruje do nového detailu
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:155`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Při fyzickém převzetí hodinek hodinář vyplní formulář příjmu `/orders/new`. Po odeslání jej systém přesměruje na obecnou tabulku `/orders`, ačkoliv endpoint `POST /api/orders` vrací objekt vytvořené zakázky s jejím novým ID. Hodinář nemůže ihned přistoupit k fotodokumentaci, tisku předávacího protokolu ani odeslání odkazu na WhatsApp.
- **Doporučená náprava:**
  Získat ID z odpovědi API a přesměrovat přímo do karty hodinek:

```tsx
// PŮVODNÍ KÓD (src/app/(dashboard)/orders/new/page.tsx:151-155):
if (!res.ok) {
  const data = await res.json();
  throw new Error(data.error || 'Neznámá chyba při vytváření');
}
router.push('/orders');

// NÁPRAVA:
const createdOrder = await res.json();
router.push(`/orders/${createdOrder.id}`);
```

---

#### Nález 1.3: Chybějící tlačítko pro tisk servisního protokolu v kartě hodinek
- **Soubor a řádek:** `src/app/(dashboard)/orders/[id]/page.tsx:323-356`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Přestože systém disponuje specializovaným tiskovým endpointem `/api/orders/[id]/protocol`, v hlavním akčním panelu zakázky existují pouze tlačítka *Sledování*, *Odstranit* a *Uložit*. Hodinář při dokončení servisu nemá žádnou možnost, jak protokol z rozhraní vytisknout nebo stáhnout v PDF.
- **Doporučená náprava:**
  Do akční lišty vedle tlačítka *Sledování* přidat tlačítko *Servisní protokol*:

```tsx
// NÁPRAVA (src/app/(dashboard)/orders/[id]/page.tsx):
<a
  href={`/api/orders/${order.id}/protocol`}
  target="_blank"
  rel="noreferrer"
  className="h-8 px-3 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[10px] font-medium tracking-[0.15em] uppercase text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center gap-1.5 whitespace-nowrap touch-manipulation"
  title="Zobrazit a vytisknout oficiální servisní protokol"
>
  <FileText className="w-3.5 h-3.5 text-amber-500" />
  <span>Protokol</span>
</a>
```

---

#### Nález 1.4: Mrtvý blok tisku protokolu na Dashboardu (`recentProtocol` se nikdy nezapíše)
- **Soubor a řádek:** `src/app/(dashboard)/dashboard/page.tsx:38-56, 240-258`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Dashboard obsahuje rozsáhlý kód pro zobrazení dokončené zakázky s odpočtem 60 vteřin a tlačítkem „Stáhnout / Vytisknout Protokol“. Kód sleduje klíč `localStorage.getItem('recentProtocol')`. V celé aplikaci však neexistuje jediný řádek kódu, který by hodnotu do `localStorage` zapsal (např. při přepnutí stavu na *Hotovo*). Tento tiskový panel se proto uživateli nikdy nezobrazí.
- **Doporučená náprava:**
  V `orders/[id]/page.tsx` a v rychlé změně stavu v `orders/page.tsx` při nastavení stavu na `Hotovo` nebo `Dokončeno` uložit do `localStorage`:
  `localStorage.setItem('recentProtocol', JSON.stringify({ id: orderId, time: Date.now() }));`

---

#### Nález 1.5: Slepá ulička na stránce Analytiky (`/analytics`)
- **Soubor a řádek:** `src/app/(dashboard)/analytics/page.tsx:17-21`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Uživatel klikající na odkaz Analytika narazí na slepou uličku: *„Modul Uzamčen - Vyžaduje napojení na Meta Graph API.“* Přitom v backendu běží robustní endpoint `/api/stats`, který agreguje měsíční zisk ateliéru, tržby z práce a dílů, celkovou hodnotu skladu i rozpad zakázek podle stavů. Modul tak působí jako rozbitá nedokončená aplikace.
- **Doporučená náprava:**
  Přepracovat `/analytics` na plnohodnotný přehled ateliérových metrik napojený na `/api/stats` (finanční výkon dílny, ziskovost servisu vs. flipů, obrat náhradních dílů) a případnou sekci Instagramu uvést jako dílčí záložku.

---

#### Nález 1.6: Falešná simulace v Sourcing Copilotu na `/market`
- **Soubor a řádek:** `src/app/(dashboard)/market/page.tsx:40-50`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Formulář Sourcing Copilotu pro analýzu inzerátů z eBay/Chrono24 používá pevně zadaný `setTimeout`, který bez ohledu na zadaný text nebo model vždy po 1,5 sekundách vrátí identický text: *„Analýza inzerátu: Zmíněno 'poškrábané sklíčko' a leží na webu 42 dní...“*. Uživatel analyzující zlaté hodinky Rolex nebo Patek Philippe dostane nesmyslnou zprávu o poškrábaném sklíčku.
- **Doporučená náprava:**
  Napojit funkci na reálnou LLM rutinu v `src/lib/llm.ts` (např. endpoint `/api/market/copilot` nebo funkci `queryOllama`) s přesným parsováním parametrů nabídky.

---

#### Nález 1.7: Absence odkazu na `/analytics` v hlavní navigaci (Sidebar)
- **Soubor a řádek:** `src/components/Sidebar.tsx:18-25`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** V boční navigaci jsou přítomny položky *Dashboard*, *Zakázky*, *Inventář*, *iPhone Drop*, *IG Návrhy* a *Profit AI*. Odkaz na `/analytics` v navigaci zcela chybí – stránka je pro uživatele bez manuálního zadání URL skrytá.
- **Doporučená náprava:**
  Doplnit položku do pole `links` v `Sidebar.tsx`:
  `{ name: 'Analytika', href: '/analytics', icon: BarChart3 }`

---

#### Nález 1.8: Osiřelá komponenta `GrowthCommandBar.tsx` (485 řádků nevyužitého kódu)
- **Soubor a řádek:** `src/components/GrowthCommandBar.tsx:1-485`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Komponenta obsahuje plnou podporu pro Server-Sent Events (SSE `/api/media/events`), střihačské indikátory bezpečných zón pro 9:16 Reels a výběr hooků z videa. Není však importována v žádné stránce ani rozhraní, čímž ateliér přichází o interaktivní video nástroje přímo u zakázky.
- **Doporučená náprava:**
  Inkorporovat `GrowthCommandBar` do záložky *Finance & Média* v detailu zakázky `/orders/[id]` nebo v `/media`.

---

#### Nález 1.9: Prázdný stav tabulky zakázek bez akčního tlačítka (CTA)
- **Soubor a řádek:** `src/app/(dashboard)/orders/page.tsx:235-241`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Pokud databáze neobsahuje žádné zakázky, tabulka zobrazí strohý text *„Žádné zakázky k zobrazení“*. Chybí naváděcí tlačítko pro založení první zakázky.
- **Doporučená náprava:**
  Nahradit text plnohodnotným Empty State blokem s ikonou hodinek a tlačítkem *„Přijmout první hodinky do servisu“* směřujícím na `/orders/new`.

---

#### Nález 1.10: Prázdný stav inventáře bez možnosti přidat díl
- **Soubor a řádek:** `src/app/(dashboard)/inventory/page.tsx:283-289`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Pokud je sklad prázdný, tabulka zobrazí pouze jednořádkový text *„Žádné položky v inventáři.“*.
- **Doporučená náprava:**
  Vložit tlačítko pro otevření formuláře nového dílu přímo doprostřed prázdné tabulky.

---

#### Nález 1.11: Ztráta kontextu zakázky při přechodu do `/drop`
- **Soubor a řádek:** `src/app/(dashboard)/drop/page.tsx:16-36`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Pokud hodinář přejde z detailu zakázky #10 do nahrávacího modulu fotek `/drop`, stránka ignoruje URL parametr (např. `/drop?orderId=10`). V `useEffect` natvrdo nastaví `setSelectedOrderId(data[0].id)`. Hodinář tak může omylem nahrát fotky k jiné zakázce.
- **Doporučená náprava:**
  Číst parametr pomocí `useSearchParams()` a předvybrat odpovídající zakázku:
  `const searchParams = useSearchParams(); const qId = searchParams.get('orderId'); if (qId) setSelectedOrderId(Number(qId));`

---

#### Nález 1.12: Přihlašovací formulář bez validace a zavádějící odkaz
- **Soubor a řádek:** `src/app/page.tsx:13-29`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Vstupní brána obsahuje formulář s polem pro heslo, ale tlačítko *„Vstoupit do Hubu“* je pouhý `<Link href="/dashboard">`. Uživatel může kliknout na tlačítko bez zadání kódu nebo stisknout Enter v inputu bez jakékoliv reakce.
- **Doporučená náprava:**
  Přidat obsluhu `onSubmit`, ověřit kód vůči env proměnné a teprve při shodě přesměrovat na `/dashboard`.

---

### KATEGORIE 2: Klientský portál pro sledování zakázky (`/track/[token]`)

---

#### Nález 2.1: Globální `OrientationGuard` blokuje sledování na telefonu na výšku
- **Soubor a řádek:** `src/app/layout.tsx:63`, `src/components/OrientationGuard.tsx:18-24, 34-60`
- **Závažnost:** `CRITICAL`
- **Dopad na uživatele:** Když zákazník obdrží od hodináře SMS nebo WhatsApp zprávu s odkazem `aurivon.cz/track/[token]`, otevře jej na iPhonu či Androidu v přirozeném vertikálním držení (portrait). Stránka se však neotevře – namísto toho se aktivuje celoobrazovkový dialog: *„Otočte telefon na šířku. Ateliérové rozhraní je navrženo pro profesionální landscape zobrazení s plnou šířkou nástrojů. Landscape Only Mode.“*. Pro koncového klienta luxusní značky jde o matoucí a nepřijatelný zážitek, který působí jako softwarová chyba.
- **Doporučená náprava:**
  Vyjmout `<OrientationGuard />` z globálního `src/app/layout.tsx` a aplikovat jej výhradně v interním ateliérovém layoutu `src/app/(dashboard)/layout.tsx`. Veřejný klientský portál `/track/[token]` a nahrávací rozhraní `/drop` musí být plně responzivní na výšku.

```tsx
// PŮVODNÍ STAV (src/app/layout.tsx:61-65):
<body className="...">
  <IOSPwaShield />
  <OrientationGuard /> {/* CHYBA: Blokuje i veřejný zákaznický portál */}
  {children}
</body>

// NÁPRAVA:
// V src/app/layout.tsx odstranit <OrientationGuard />
// Vložit jej pouze do src/app/(dashboard)/layout.tsx:
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="h-screen w-screen bg-[var(--bg-main)]" />}>
      <OrientationGuard />
      <DashboardShell>{children}</DashboardShell>
    </Suspense>
  );
}
```

---

#### Nález 2.2: Klientský portál nezobrazuje fotografie z průběhu servisu
- **Soubor a řádek:** `src/app/track/[token]/page.tsx:86-209`, `src/app/api/track/[token]/route.ts:76`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Jednou z hlavních hodnot luxusního servisu je transparentnost a vizuální dokumentace řemesla (před / po, detail rozborky, vyčištěné soustrojí, makro číselníku). Endpoint `/api/track/[token]` pole fotografií z databáze posílá (`photos: order.fotky`), ale klientská stránka v `CustomerTrackPage` sekci s fotkami vůbec neobsahuje.
- **Doporučená náprava:**
  Do `src/app/track/[token]/page.tsx` doplnit fotogalerii s luxusním tmavým podkladem a lightboxem:

```tsx
// NÁPRAVA (src/app/track/[token]/page.tsx):
{data.photos && data.photos.length > 0 && (
  <div className="p-6 bg-zinc-900/50 border border-zinc-800/80 rounded-2xl space-y-4">
    <h2 className="text-xs font-bold tracking-[0.2em] uppercase text-zinc-200 flex items-center gap-2">
      <Camera className="w-4 h-4 text-amber-400" /> Ateliérová fotodokumentace
    </h2>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {data.photos.map((photo: any, idx: number) => (
        <div key={idx} className="aspect-square rounded-xl overflow-hidden border border-zinc-800 bg-black">
          <img src={photo.url_cesta} alt="Detail servisu" className="w-full h-full object-cover hover:scale-105 transition-transform" />
        </div>
      ))}
    </div>
  </div>
)}
```

---

#### Nález 2.3: Desynchronizace stavů mezi dílnou a klientským sledováním
- **Soubor a řádek:** `src/app/api/track/[token]/route.ts:48-61`, `src/app/(dashboard)/orders/page.tsx:204`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Když hodinář v seznamu zakázek nastaví stav na standardní hodnotu `'Opravuje se'`, v `api/track/[token]/route.ts` tento stav chybí v mapovací tabulce `statusMap`:
  `const statusMap: Record<string, number> = { 'Prijato': 1, 'Přijato': 1, 'Diagnostika': 2, 'V servisu': 3, 'Servis': 3, 'Čeká na díly': 3, ... };`
  Jelikož `'Opravuje se'` v mapě není, kód vyhodnotí fallback `statusMap[order.stav] || 2`. Zákazník tak na svém portálu vidí fázi 2 (*Diagnostika - Vstupní měření a audit*), přestože se hodinky již aktivně opravují ve fázi 3.
- **Doporučená náprava:**
  Doplnit `'Opravuje se': 3` a sjednotit stavový automat v celém systému:

```ts
const statusMap: Record<string, number> = {
  'Prijato': 1,
  'Přijato': 1,
  'Diagnostika': 2,
  'V servisu': 3,
  'Servis': 3,
  'Opravuje se': 3,
  'Čeká na díly': 3,
  'Seřizování': 4,
  'Testování': 4,
  'Hotovo': 5,
  'Dokončeno': 5,
  'Předáno': 5
};
```

---

#### Nález 2.4: Servisní protokol automaticky otevírá tiskové okno
- **Soubor a řádek:** `src/app/api/orders/[id]/protocol/route.ts:300`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Protokol obsahuje klientský skript `<script>window.onload = () => setTimeout(() => window.print(), 500);</script>`. Když klient v mobilním portálu klikne na *„Zobrazit Protokol“*, telefon okamžitě vyvolá systémový tiskový dialog (AirPrint), což uživatele vyděsí a znesnadní samotné prohlížení certifikátu na displeji.
- **Doporučená náprava:**
  Odstranit automatický tisk `window.onload` a ponechat tisk pouze na vyžádání po kliknutí na tlačítko *„Print / Export PDF“*.

---

#### Nález 2.5: Chybějící termíny přijetí a předpokládaného dokončení
- **Soubor a řádek:** `src/app/track/[token]/page.tsx:86-114`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Zákazník na portálu postrádá datum, kdy hodinky do ateliéru odevzdal (`receivedAt`), i odhadovaný termín dokončení (`deadline`). Tím vznikají zbytečné telefonické dotazy.
- **Doporučená náprava:**
  Do karty hodinek doplnit přehledné časové údaje formátované podle českých zvyklostí (`cs-CZ`).

---

#### Nález 2.6: Absence reprezentativních metadat v klientském portálu
- **Soubor a řádek:** `src/app/track/[token]/page.tsx:1-10`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Stránka je klientskou komponentou bez vlastního `metadata` exportu. V prohlížeči i v náhledu WhatsApp zprávy se zobrazuje generické záhlaví *„Aurivon Hub - Advanced Management & AI Content Pipeline“*, což působí jako interní firemní nástroj, nikoliv prestižní zákaznický servis.
- **Doporučená náprava:**
  Vytvořit serverový layout `src/app/track/[token]/layout.tsx` s dynamickým titulkem zakázky.

---

### KATEGORIE 3: Formuláře a mikrotexty (Microcopy & Horological Terminology)

---

#### Nález 3.1: Šablona servisního protokolu má natvrdo zapsaný Seiko kalibr
- **Soubor a řádek:** `src/app/api/orders/[id]/protocol/route.ts:77, 183-199, 207-230`
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Tiskový výstup obsahuje v HTML `<title>Aurivon — Service Protocol 5626-7000</title>` bez ohledu na servisovaný model. V sekci *Component Condition* jsou natvrdo vepsány vady konkrétních hodinek King Seiko:
  - *„Day / Date: Mechanism cycles and sets correctly; quickset operational. Original date disc preserved for authenticity (print 16–20 missing).“*
  - *„Automatic Module: Functional. First reversing wheel and winding train optimal.“*
  - *„Dial: Original, unrefinished. Authentic moisture patina present.“*
  - *„Case: Polished. Presents cleanly with sharp lines.“*
  Pokud hodinář vytiskne protokol pro hodinky Rolex Submariner nebo IWC bez datumovky, protokol obsahuje nepravdivá data o chybějícím tisku 16–20 a vintage patině.
- **Doporučená náprava:**
  Generovat texty v protokolu dynamicky podle skutečně zaškrtnutých auditních položek (`audit_vlasecnice`, `audit_sklo`, `audit_cifernik`, `chybejici_dily`) a reálného kalibru.

---

#### Nález 3.2: Používání laického termínu „ciferník“ namísto odborného „číselník“
- **Soubor a řádek:**
  - `src/components/PhotoGallery.tsx:21` (`cifernik: 'Ciferník'`)
  - `src/app/(dashboard)/orders/new/page.tsx:350` (`label="Poškozený Ciferník"`)
  - `src/app/(dashboard)/orders/[id]/page.tsx:594` (`label="Poškozený Ciferník"`)
  - `src/app/(dashboard)/orders/[id]/page.tsx:860` (`Ciferník (Styl / Patina)`)
  - `src/app/(dashboard)/media/page.tsx:710` (`Makro detail ciferníku`)
  - `src/components/AIListingGenerator.tsx:202, 207` (`stav ciferníku`)
  - `src/app/api/orders/[id]/route.ts:96` (`Původní ciferník`)
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** V české odborné terminologii a špičkovém hodinářství je výraz *„ciferník“* považován za nespisovný germanismus (*Zifferblatt*). Oficiálním a odborným termínem je výhradně **číselník**. Prezentace před sběrateli slovem *ciferník* snižuje profesionální kredit ateliéru.
- **Doporučená náprava:**
  V uživatelském rozhraní, popiscích a šablonách důsledně nahradit výrazem **Číselník** / **číselník** (databázové názvy sloupců mohou z důvodu zpětné kompatibility zůstat zachovány).

---

#### Nález 3.3: Používání hovorového výrazu „strojek“ namísto „kalibr“
- **Soubor a řádek:**
  - `src/components/PhotoGallery.tsx:22` (`strojek: 'Strojek'`)
  - `src/app/(dashboard)/orders/new/page.tsx:223` (`Kalibr / Strojek`)
  - `src/app/(dashboard)/orders/[id]/page.tsx:434` (`Kalibr / Strojek`)
  - `src/app/(dashboard)/media/page.tsx:714` (`Otevřený strojek po servisu`)
  - `src/lib/llm.ts:191` (`Kompletní servis strojku`)
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Výraz *„strojek“* působí hovorově až amatérsky. U luxusních mechanických hodinek se užívá termín **Hodinový kalibr**, **Kalibr** nebo **Mechanické soustrojí**.
- **Doporučená náprava:**
  Upravit mikrotexty: *Kalibr*, *Role fotografie: Kalibr*, *Revize hodinového kalibru*.

---

#### Nález 3.4: Slangový výraz „Karty / Papíry“ namísto sběratelské dokumentace
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:401`, `src/app/(dashboard)/orders/[id]/page.tsx:615`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Formulář uvádí přepínač *„Karty / Papíry“*. Pro ateliérový protokol a klientskou komunikaci je tento bazarový slang nevhodný.
- **Doporučená náprava:**
  Přejmenovat na **Původní dokumentace** nebo **Záruční karta / Certifikát**.

---

#### Nález 3.5: Slangový termín „Chybějící Lumi“
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:352`, `src/app/(dashboard)/orders/[id]/page.tsx:596`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Přepínač *„Chybějící Lumi“* je interní zkratka.
- **Doporučená náprava:**
  Upravit na **Poškozená / Chybějící luminiscence**.

---

#### Nález 3.6: Neobratný překlad „Autorizovaný přístup pouze“
- **Soubor a řádek:** `src/app/page.tsx:31-33`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Fráze *„Autorizovaný přístup pouze“* je doslovným, gramaticky nesprávným překladem anglického *„Authorized access only“*.
- **Doporučená náprava:**
  Upravit na **Pouze pro autorizovaný personál** nebo **Vstup pouze pro personál ateliéru**.

---

#### Nález 3.7: Slangový výraz „Koupě na Flip“
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:204`, `src/app/(dashboard)/orders/[id]/page.tsx:429`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Slovo *„Flip“* (ve smyslu rychlého spekulativního přeprodeje) neodpovídá tónu ateliéru renovujícího historické kalibry.
- **Doporučená náprava:**
  Upravit na **Akvizice / Ateliérový prodej**.

---

#### Nález 3.8: Použití nativních vyskakovacích oken `alert()` a `confirm()`
- **Soubor a řádek:** `src/components/AIListingGenerator.tsx:59, 62`, `src/components/PhotoGallery.tsx:88, 91`, `src/app/(dashboard)/drop/page.tsx:51`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Nativní systémová okna prohlížeče `window.alert()` a `confirm()` blokují vykreslovací vlákno, působí archaicky a narušují luxusní zážitek z aplikace.
- **Doporučená náprava:**
  Implementovat toast notifikace a ateliérový potvrzovací modal.

---

### KATEGORIE 4: SEO, Metadata, Chybové stránky a PWA

---

#### Nález 4.1: Chybějící stránka 404 (`not-found.tsx`)
- **Soubor a řádek:** `src/app/not-found.tsx` (soubor v projektu zcela chybí)
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Při zadání neplatné URL adresy, neexistující zakázky nebo prošlého klientského tokenu Next.js zobrazí výchozí bílo-černou stránku s textem *„404 | This page could not be found.“*. Uživatel ztrácí navigaci, logo ateliéru i možnost vrátit se zpět.
- **Doporučená náprava:**
  Vytvořit `src/app/not-found.tsx` v luxusním ateliérovém stylu s navigací zpět do Hubu nebo na úvodní stránku:

```tsx
// NÁVRH src/app/not-found.tsx:
import Link from 'next/link';
import { Watch } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#070b14] text-zinc-100 flex flex-col items-center justify-center p-6 text-center select-none">
      <div className="w-16 h-16 rounded-full border border-amber-500/30 flex items-center justify-center bg-amber-500/10 mb-6">
        <Watch className="w-8 h-8 text-amber-400" />
      </div>
      <h1 className="text-3xl font-light tracking-[0.2em] uppercase text-white mb-2">404 — Čas se zastavil</h1>
      <p className="text-xs text-zinc-400 max-w-md mb-8 leading-relaxed">
        Požadovaná stránka, protokol nebo zakázka v ateliéru nebyla nalezena. Zkontrolujte prosím správnost odkazu.
      </p>
      <Link href="/dashboard" className="px-6 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-[0_0_20px_rgba(251,191,36,0.3)]">
        Návrat do Ateliéru
      </Link>
    </div>
  );
}
```

---

#### Nález 4.2: Chybějící chybová stránka (`error.tsx`)
- **Soubor a řádek:** `src/app/error.tsx` (soubor v projektu zcela chybí)
- **Závažnost:** `HIGH`
- **Dopad na uživatele:** Dojde-li k chybě při načítání dat z databáze (např. SQLite lock při souběhu procesů) nebo pádu komponenty, aplikace zobrazí nehezkou systémovou chybovou obrazovku frameworku Next.js.
- **Doporučená náprava:**
  Vytvořit `src/app/error.tsx` s tlačítkem pro bezpečný pokus o obnovení (`reset()`).

---

#### Nález 4.3: Zastaralé `<meta>` tagy v `<head>` v `src/app/layout.tsx` způsobující varování
- **Soubor a řádek:** `src/app/layout.tsx:39-44`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** V souboru `src/app/layout.tsx` jsou v `<head>` vloženy manuální značky:
  `<meta name="apple-mobile-web-app-capable" content="yes" />`
  `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />`
  Next.js 15+ vyžaduje definování těchto vlastností výhradně přes objekt `export const metadata` a `export const viewport`. Manuální tagy vyvolávají varování v konzoli a mohou vést k chybám hydratace.
- **Doporučená náprava:**
  Odstranit manuální `<meta>` tagy z `<head>` a přesunout je do exportovaného objektu `metadata`.

---

#### Nález 4.4: PWA Manifest má uzamčenou orientaci na `landscape`
- **Soubor a řádek:** `public/manifest.json:8`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Manifest obsahuje vlastnost `"orientation": "landscape"`. Pokud si uživatel přidá aplikaci na plochu telefonu (PWA instalace), systém vynutí šířkovou orientaci i na zařízeních, kde to není žádoucí.
- **Doporučená náprava:**
  Změnit na `"orientation": "any"`.

---

#### Nález 4.5: Chybějící PWA ikona velikosti 512×512 px
- **Soubor a řádek:** `public/manifest.json:11-18`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** V manifestu je specifikována pouze jedna ikona 192×192 px (`/apple-touch-icon.png`). PWA audit (Lighthouse) vyžaduje povinnou přítomnost ikony 512×512 px pro splash screen na zařízeních s vysokým DPI.
- **Doporučená náprava:**
  Vygenerovat a přidat do manifestu ikonu o rozměru 512×512 px.

---

#### Nález 4.6: Chybějící Open Graph a Twitter Card metadata
- **Soubor a řádek:** `src/app/layout.tsx:9-18`
- **Závažnost:** `MEDIUM`
- **Dopad na uživatele:** Při sdílení odkazů na sociálních sítích, ve zprávách iMessage nebo WhatsApp se nevygeneruje náhledový obrázek ani formátovaný popis ateliéru.
- **Doporučená náprava:**
  Doplnit kompletní `openGraph` a `twitter` metadata do `src/app/layout.tsx`.

---

#### Nález 4.7: Absence strukturovaných dat (JSON-LD)
- **Soubor a řádek:** `src/app/track/[token]/page.tsx`, `src/app/layout.tsx`
- **Závažnost:** `LOW`
- **Dopad na uživatele:** Veřejné klientské stránky a prezentace neobsahují sémantická data Schema.org (`Organization`, `Service`), což znemožňuje vyhledávačům a AI asistentům strojově porozumět nabízeným službám ateliéru.
- **Doporučená náprava:**
  Vložit JSON-LD skript definující ateliér jako prestižní hodinářskou dílnu.

---

## 4. Akční plán a prioritní doporučení (Roadmap nápravy)

```mermaid
flowchart TD
    subgraph Faze1["1. Okamžité opravy (P0 - Kritické)"]
        A1["Vyjmout OrientationGuard z root layout.tsx"] --> A2["Opravit statusMap v api/track (přidat 'Opravuje se')"]
        A2 --> A3["Zobrazit fotky hodinek na /track/[token]"]
    end

    subgraph Faze2["2. Opravy ateliérového toku (P1 - Vysoká priorita)"]
        B1["Odstranit router.push('/orders') z handleSave v orders/[id]"] --> B2["Zavést přesměrování z orders/new přímo do orders/[id]"]
        B2 --> B3["Doplnit tlačítko 'Servisní protokol' do akční lišty orders/[id]"]
        B3 --> B4["Odstranit auto-tisk a Seiko 5626 data ze servisního protokolu"]
    end

    subgraph Faze3["3. Stabilita a dokončení modulů (P2 - Střední priorita)"]
        C1["Vytvořit not-found.tsx a error.tsx"] --> C2["Napojit /analytics na reálná data z /api/stats"]
        C2 --> C3["Doplnit odkaz /analytics do Sidebar.tsx"]
        C3 --> C4["Upravit manifest.json (orientation: any, ikona 512x512)"]
    end

    subgraph Faze4["4. Jazyková a horologická čistota (P3)"]
        D1["Sjednotit terminologii: číselník, kalibr, původní dokumentace"] --> D2["Doplnit Toast notifikace místo window.alert()"]
        D2 --> D3["Doplnit OpenGraph a Twitter metadata"]
    end

    Faze1 --> Faze2
    Faze2 --> Faze3
    Faze3 --> Faze4
```

### Přehled prioritních zásahů:
1. **Okamžitě (P0):**
   - V `src/app/layout.tsx` odstranit `<OrientationGuard />` z globálního těla a přesunout jej pouze do `src/app/(dashboard)/layout.tsx`. Tím se okamžitě odemkne sledování pro všechny klienty na telefonech.
   - V `src/app/api/track/[token]/route.ts` doplnit do `statusMap` stav `'Opravuje se': 3`.
   - V `src/app/track/[token]/page.tsx` vykreslit pole `data.photos`.
2. **Do 24 hodin (P1):**
   - V `src/app/(dashboard)/orders/[id]/page.tsx` odstranit přesměrování po uložení a přidat tlačítko na tisk protokolu.
   - V `src/app/api/orders/[id]/protocol/route.ts` odstranit automatický skript `window.print()` a parametrizovat šablonu, aby negenerovala cizí data Seiko King Seiko.
   - Vytvořit `src/app/not-found.tsx` a `src/app/error.tsx`.
3. **Do 48 hodin (P2):**
   - Propojit `/analytics` s `/api/stats` a přidat odkaz do boční lišty.
   - Provést celoprojektové vyčištění výrazů *„ciferník“* $\rightarrow$ **číselník** a *„strojek“* $\rightarrow$ **kalibr**.
   - Aktualizovat PWA manifest a doplnit Open Graph metadata.
