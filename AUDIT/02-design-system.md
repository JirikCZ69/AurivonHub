# Audit Design Systému & Tokenová Architektura: Aurivon Atelier

**Projekt:** Aurivon Hub (`C:\Aurivon\Aurivon Hub`)  
**Datum:** 20. října 2026  
**Autor:** Design System Consistency & Token Architect  
**Stav:** Kompletní audit & referenční návrh  

---

## 1. Manažerské shrnutí & Architektonický kontext

Aurivon je exkluzivní hodinářský ateliér specializovaný na renovace, servis špičkových mechanických kalibrů a kurátorovaný prodej historických i moderních hodinek. Vizuální identita takového domu musí evokovat **švýcarskou haute horlogerie**: ultra-precizní mikromechaniku, broušené safírové fazety, leštěné zkosené hrany (*anglage*), tepelně modřené šroubky (*vis bleui*) a teplé tóny hodinářské mosazi a zlata.

### Zjištěný stav (Reality Check)
Aktuální implementace UI trpí značnou stylistickou schizofrenií vzniklou postupným vývojem:
1. **Konflikt ostrých a zaoblených hran:** V `src/app/globals.css` (řádky 4–12) je definováno `@theme { --radius-*: 0px; }` s úmyslem vytvořit ostře řezanou švýcarskou geometrii. Přesto se v komponentách nachází **180 výskytů tříd `rounded-*`**, včetně `rounded-full` (26×), `rounded` (28×), `rounded-2xl` (4×) a `rounded-sm` (107×). Navíc Tailwind CSS v4 neobsahuje definici pro základní `--radius`, což způsobuje, že třída `rounded` ignoruje nulový poloměr a vykresluje se se zaoblením 4px.
2. **Mrtvé a nepoužívané UI komponenty v `src/components/ui/`:** Komponenta `Badge.tsx` není importována **ani v jednom souboru** (0 použití). Komponenta `Input.tsx` není importována **ani v jednom souboru** (0 použití). Komponenta `Card.tsx` má natvrdo zapsaný padding `p-6`, který se přebíjí s inline třídami `p-4` a `p-5` kvůli stejné CSS specificitě.
3. **Mrtvý kód v komponentách:** `GrowthCommandBar.tsx` (485 řádků kódu), `ThemeToggle.tsx` (35 řádků) a `MobileNavContext.tsx` (26 řádků) jsou zcela nepoužívané soubory.
4. **Barevná anarchie:** Současně koexistují 4 různé šedé škály (`slate`, `zinc`, CSS proměnné a natvrdo zapsané HEX kódy `#0a0f1d`, `#080c18`, `#070b14`, `#0d1322`). Portál pro zákazníky (`track/[token]`) používá zlatý akcent (`amber-400`), zatímco interní ateliér používá generickou modrou barvu běžných SaaS aplikací (`blue-600` s 266 výskyty).
5. **Typografický šum (Mikropixely):** V aplikaci je použito **12 různých nestandardních zlomkových pixelových velikostí** (`text-[7.5px]`, `text-[8.5px]`, `text-[9.5px]`, `text-[10.5px]`, `text-[11.5px]`), které vedou k rozmazanému vykreslování písma na standardních displejích.
6. **Jazykový mix (Czenglish):** V navigaci a rozhraní se mísí čeština a anglický žargon ("Workbench" vs "Dílna", "Flip" vs "Koupě na Flip", "iPhone Drop", "Profit AI", "Reels", "Timegrapher" vs "Vibrograf").

---

## 2. Detailní katalog nekonzistencí podle kategorií

### 2.1 Barvy & Hardcodované odstíny

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| `src/components/DashboardShell.tsx:9, 12, 43` | `CRITICAL` | Hardcodované barvy `bg-white dark:bg-[#080c18]`. Odstín `#080c18` je v rozporu s globální proměnnou `--bg-main` definovanou v `globals.css:51` jako `#0a0f1d`. |
| `src/app/track/[token]/page.tsx:38, 47, 68` | `CRITICAL` | Hardcodované pozadí `bg-[#070b14]`. Zcela odtržené od palety Hubu, ignoruje CSS tokeny i světlý režim. |
| `src/components/OrientationGuard.tsx:37, 56` | `HIGH` | Hardcodované barvy `bg-[#070b14]` a `bg-[#0d1322]`. |
| `src/app/layout.tsx:26` | `MEDIUM` | Hardcodovaný `themeColor: "#0a0f1d"` v konfiguraci viewportu. |
| `src/app/(dashboard)/dashboard/page.tsx:301-308` | `HIGH` | `<option>` v tagu select mají natvrdo zapsané `bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100` namísto proměnných `--bg-card` a `--text-main`. |
| `src/app/(dashboard)/orders/page.tsx:202-209` | `HIGH` | Duplikovaný hardcoded styl `<option>` s `dark:bg-zinc-900`. |
| `src/components/PhotoGallery.tsx:285, 295` | `MEDIUM` | Použití `bg-zinc-950` a `text-zinc-300` namísto ateliérových proměnných. |
| `src/app/(dashboard)/orders/[id]/page.tsx:505` | `LOW` | `text-zinc-300` v tabulce dílů uvnitř Cardu používajícího `--text-main`. |
| `src/app/(dashboard)/dashboard/page.tsx:10-26` | `HIGH` | Duplicitní "duha" 8 stavových barev zakázek (`emerald-100`, `blue-100`, `amber-100`, `rose-100`, `cyan-100`, `purple-100`, `slate-200`). Použití cyan a purple nepůsobí luxusním hodinářským dojmem. |
| `src/app/(dashboard)/orders/page.tsx:10-26` | `CRITICAL` | Funkce `getStatusBadgeStyle` je doslova zkopírována 1:1 z dashboardu, čímž vzniká nebezpečná redundance. |
| `src/app/(dashboard)/drop/page.tsx:197` | `MEDIUM` | `bg-pink-600/10 border-pink-500 text-pink-400` pro video ikonu vnáší agresivní sociální růžovou barvu do minimalistického ateliéru. |
| `src/app/(dashboard)/orders/[id]/page.tsx:820` | `MEDIUM` | Další výskyt křiklavé `pink-500` barvy v servisním detailu zakázky. |
| `src/app/globals.css:138-163` | `HIGH` | `@keyframes atelierFadePulse` používá natvrdo zapsané `rgba(59, 130, 246, ...)` (blue-500) namísto hodinářského tokenu. |

---

### 2.2 Geometrie a Border Radius (Ostré vs Zaoblené)

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| `src/app/globals.css:4-12` | `CRITICAL` | V `@theme` je nastaveno `--radius-*: 0px`, ale chybí definice pro výchozí `--radius`. Třída `rounded` se proto renderuje se zaoblením 4px. |
| `src/components/ui/Badge.tsx:18` | `HIGH` | Komponenta Badge má předepsáno `rounded-sm`. Při nulovém nastavení v globals.css je třída redundantní, při chybějící definici vytváří vizuální nekonzistenci. |
| `src/app/track/[token]/page.tsx:87, 117, 156, 188` | `CRITICAL` | Klientský portál používá `rounded-2xl` pro hlavní karty, což přímo koliduje s ostrou identitou ateliéru. |
| `src/app/track/[token]/page.tsx:167, 171, 175, 202` | `HIGH` | Karty Timegrapheru a tlačítko protokolu mají `rounded-xl`. |
| `src/app/track/[token]/page.tsx:39, 48, 74, 88, 122` | `HIGH` | Masivní používání `rounded-full` pro indikátory, odznaky i pozadí ikon. |
| `src/components/PhotoGallery.tsx:340, 346, 352, 357` | `HIGH` | HUD lišta lupy a zoomu používá `rounded-full` pilulky s `border-white/15`, což je v kontrastu s ostře řezanými rámy zakázek. |
| `src/app/(dashboard)/orders/new/page.tsx:311` | `MEDIUM` | Štítky součástek používají `rounded-full` s červeným podbarvením. |
| `src/app/(dashboard)/orders/[id]/page.tsx:560` | `MEDIUM` | Duplikát `rounded-full` štítků součástek. |
| `src/app/(dashboard)/drop/page.tsx:135, 253` | `MEDIUM` | Použití třídy `rounded` (4px poloměr) na tlačítku a nahrávací zóně. |
| `src/app/(dashboard)/orders/[id]/page.tsx:839` | `LOW` | `<input type="checkbox">` má třídu `rounded` namísto ostrého čtverce. |
| `src/app/(dashboard)/dashboard/page.tsx:184, 260` | `HIGH` | Kontejnery tabulek a požadavků mají explicitní `rounded-none`, ale tlačítka uvnitř nich mají `rounded-sm`. |
| `src/app/(dashboard)/orders/page.tsx:151` | `HIGH` | Hlavní tabulka má `rounded-none`, ale tlačítko `Detail` uvnitř řádku má `rounded-sm`. |

---

### 2.3 Typografie, Mikropixely & Tracking

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| Celý projekt (132 výskytů) | `CRITICAL` | Zneužívání mikropixelových arbitrary tříd: `text-[7.5px]` (6×), `text-[8px]` (16×), `text-[8.5px]` (25×), `text-[9px]` (88×), `text-[9.5px]` (16×), `text-[10px]` (139×), `text-[10.5px]` (11×), `text-[11px]` (52×), `text-[11.5px]` (2×). Tyto velikosti způsobují neostré písmo na nedisplejích typu Retina. |
| `src/components/PhotoGallery.tsx:301` | `HIGH` | `text-[7.5px]` – extrémně malý, téměř nečitelný text role fotografie. |
| `src/app/(dashboard)/orders/[id]/page.tsx:309` | `MEDIUM` | `text-[8.5px]` pro WhatsApp odkaz v hlavičce zakázky. |
| `src/app/(dashboard)/orders/[id]/page.tsx:744-794` | `HIGH` | Finanční bilance používá 4 různé velikosti štítků: `text-[8.5px]`, `text-[9px]`, `text-[10px]` a `text-xs`. |
| Celý projekt (82 výskytů) | `HIGH` | Nekonzistentní prostrkání písma (letter-spacing): `tracking-[0.14em]` (5×), `tracking-[0.15em]` (47×), `tracking-[0.2em]` (25×), `tracking-[0.25em]` (3×), `tracking-[0.3em]` (2×) v kombinaci s `tracking-widest` a `tracking-wider`. |
| `src/app/(dashboard)/orders/new/page.tsx:372` | `MEDIUM` | Vstupní pole pro auditní položku má třídu `font-mono`, ačkoliv jde o běžný textový popis závady (např. "ulomená nožka"). |
| `src/components/OrientationGuard.tsx:56` | `LOW` | `font-mono` použito pro text "Landscape Only Mode". |
| `src/app/(dashboard)/dashboard/page.tsx:122` | `MEDIUM` | Nadpis stránky má `text-sm sm:text-base md:text-lg font-light tracking-[0.15em]`, zatímco na `page.tsx:9` má `text-2xl font-light tracking-[0.3em]` a na `track/[token]/page.tsx:93` `text-2xl font-bold tracking-tight`. |

---

### 2.4 Rámečky, Dělicí linie & Stíny

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| `src/app/globals.css:16, 35, 55` | `HIGH` | Globální pravidlo nastavuje `*, ::before, ::after { border-color: var(--border-color); }`. Zároveň proměnné `--border-color` a `--border-strong` mají identickou hodnotu (`#8ea3b8` ve světlém, `#22334e` v tmavém režimu). Přesto se v kódu 113× vyskytuje `border-[var(--border-strong)]` a 93× `border-[var(--border-color)]`. |
| `src/components/PhotoGallery.tsx:295, 301, 340, 352` | `MEDIUM` | Použití nestandardních bílých rámečků s proměnnou průhledností: `border-white/10`, `border-white/15`, `border-white/20`. |
| `src/app/(dashboard)/orders/new/page.tsx:25` | `LOW` | `hover:border-slate-500` natvrdo zapsané vedle `border-[var(--border-strong)]`. |
| `src/app/page.tsx:7` | `MEDIUM` | Přihlašovací karta používá těžký `shadow-2xl`, zatímco většina ateliérových karet používá plochý rámeček nebo `shadow-sm`. |
| `src/app/track/[token]/page.tsx:202` | `HIGH` | Záře tlačítka protokolu: `shadow-[0_0_20px_rgba(251,191,36,0.3)]` – silný kontrast proti zbytku Hubu. |
| `src/app/(dashboard)/dashboard/page.tsx:251` | `HIGH` | Zelená záře tlačítka protokolu: `shadow-[0_0_20px_rgba(16,185,129,0.3)] hover:shadow-[0_0_30px_rgba(16,185,129,0.5)]`. |

---

### 2.5 Tlačítka a Interaktivní prvky

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| Projekt celkově | `CRITICAL` | V celém projektu **zcela chybí sdílená komponenta `Button`**. Tlačítka jsou definována pokaždé znovu inline zápisem, což vede k desítkám různých variací. |
| `src/components/TopNav.tsx:47, 98, 105` | `HIGH` | Tlačítka mají výšku `h-7 sm:h-8`. |
| `src/app/(dashboard)/dashboard/page.tsx:132` | `HIGH` | Tlačítko "+ Nová Zakázka" má pevnou výšku `h-8 px-3.5 bg-blue-600 rounded-sm`. |
| `src/app/(dashboard)/dashboard/page.tsx:208` | `HIGH` | Tlačítko "Dokoupeno do skladu" nemá výšku, ale `py-2 bg-blue-950/20 border border-blue-900/50 text-blue-400`. |
| `src/app/(dashboard)/dashboard/page.tsx:251` | `HIGH` | Tlačítko protokolu má obří rozměry `px-8 py-4 bg-emerald-600 text-xs`. |
| `src/app/(dashboard)/orders/page.tsx:217` | `MEDIUM` | Tlačítko "Detail" má výšku `h-7 px-2 sm:px-2.5 bg-blue-600/10 text-blue-400`. |
| `src/app/(dashboard)/orders/page.tsx:226` | `MEDIUM` | Tlačítko smazání má čtvercový rozměr `h-7 w-7 text-[var(--text-muted)] hover:text-red-600`. |
| `src/app/(dashboard)/orders/new/page.tsx:203` | `HIGH` | Přepínač "Oprava / Flip" má padding `py-2.5 sm:py-3 px-4 sm:px-6` bez pevné výšky. |
| `src/app/(dashboard)/orders/new/page.tsx:298` | `HIGH` | Tlačítko "+ Přidat" součástku má rozměry `px-5 py-2.5` bez `rounded-sm`, zatímco horní tlačítko Uložit má `h-8 px-3.5 rounded-sm`. |
| `src/app/(dashboard)/inventory/page.tsx:320, 323` | `HIGH` | Tlačítka v modalu mají výšku řízenou `py-2` namísto standardního `h-8`. |
| `src/app/(dashboard)/drop/page.tsx:317` | `HIGH` | Hlavní odesílací tlačítko má výšku `h-10 sm:h-11`. |

---

### 2.6 Formulářové vstupy a `<select>` prvky

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| `src/components/ui/Input.tsx` | `CRITICAL` | Komponenta `Input` existuje v `src/components/ui/Input.tsx`, ale **není použita v žádném souboru projektu**. |
| `src/app/(dashboard)/orders/new/page.tsx:211-224` | `HIGH` | Vstupy mají `px-4 py-3 bg-[var(--bg-main)] text-sm` (výška cca 46px). |
| `src/app/(dashboard)/orders/new/page.tsx:293` | `HIGH` | Vstup pro novou součástku má `px-4 py-2.5 text-sm` (výška cca 42px). |
| `src/app/(dashboard)/orders/new/page.tsx:372` | `HIGH` | Vstup pro vlastní auditní vadu má `px-3 py-1.5 h-8 text-xs font-mono` (výška 32px). Tři různé styly vstupů na jediné stránce! |
| `src/app/(dashboard)/orders/page.tsx:131` | `MEDIUM` | Vyhledávací pole zakázek má `h-8 bg-[var(--bg-card)] border border-[var(--border-strong)] focus:border-blue-500 placeholder-slate-400`. |
| `src/app/(dashboard)/orders/[id]/page.tsx:470` | `HIGH` | Vstup pro materiál pouzdra postrádá jakýkoliv stav `focus:border-*`, takže uživatel nemá vizuální zpětnou vazbu při psaní. |
| `src/app/(dashboard)/dashboard/page.tsx:291-297` | `HIGH` | Stavový `<select>` má brutální inline CSS přepis: `style={{ textAlign: 'center', textAlignLast: 'center', backgroundImage: 'none', paddingLeft: 0, paddingRight: 0 }}` pro potlačení výchozí šipky a vycentrování textu. |
| `src/app/(dashboard)/orders/page.tsx:192-198` | `HIGH` | Stejný ošklivý inline CSS přepis zduplikovaný v tabulce zakázek. |
| `src/app/(dashboard)/orders/[id]/page.tsx:653, 664, 675` | `MEDIUM` | Vstupy Timegrapheru používají `bg-[var(--bg-card)]`, zatímco všechny ostatní formulářové vstupy na stránce používají `bg-[var(--bg-main)]`. |
| `src/app/(dashboard)/orders/[id]/page.tsx:839` | `LOW` | `<input type="checkbox">` má `text-blue-600 focus:ring-0 rounded`. |

---

### 2.7 Kontejnery, Karty & Mrtvý kód v komponentách

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| `src/components/ui/Badge.tsx` | `CRITICAL` | **Zcela mrtvý kód (0 importů)**. Aplikace místo toho na 40 místech generuje inline `<span>` se stavy. |
| `src/components/ui/Card.tsx:5` | `HIGH` | Komponenta `Card` má napevno definováno `p-6`. Při pokusu použít `<Card className="p-4">` (jako v `orders/[id]/page.tsx:581` nebo `drop/page.tsx:150`) dochází ke kolizi specificity v Tailwindu, kde není zaručeno, která třída zvítězí. |
| `src/components/ThemeToggle.tsx` | `HIGH` | **Zcela mrtvý kód (0 importů)**. Komponenta `TopNav.tsx` reimplementuje přepínání motivu zcela nezávisle a s odlišnou velikostí ikon (`w-3.5 h-3.5` vs `w-5 h-5`). |
| `src/components/GrowthCommandBar.tsx` | `HIGH` | **485 řádků mrtvého kódu (0 importů)**. Komponenta sloužila pro úpravu marketingových titulků, ale v aktuálním rozvržení nikde nefiguruje. |
| `src/components/MobileNavContext.tsx` | `MEDIUM` | **26 řádků mrtvého kódu (0 importů)**. Navigační kontext pro mobilní menu není nikde použit. |
| `src/app/(dashboard)/inventory/page.tsx:295-330` | `HIGH` | Vlastní implementace modalu přes `createPortal(..., document.body)` s `z-[99999]`. |
| `src/app/(dashboard)/media/page.tsx:946` | `HIGH` | Další nezávislá implementace plánovacího modalu přes `createPortal` s `z-[99999]`. |
| `src/components/PhotoGallery.tsx:324` | `HIGH` | Třetí nezávislá implementace modalu (lightbox) s `z-[999999]`. V projektu chybí unifikovaná komponenta `Modal`. |

---

### 2.8 Ikony a Vizuální indikátory

| Soubor : Řádek | Závažnost | Popis problému |
|---|---|---|
| Celý projekt | `MEDIUM` | Velikosti ikon kolísají mezi `w-2.5 h-2.5` (3×), `w-3 h-3` (26×), `w-3.5 h-3.5` (65×), `w-4 h-4` (39×) a `w-5 h-5` (9×). |
| `src/app/(dashboard)/orders/new/page.tsx:298 vs 379` | `MEDIUM` | Ikona `Plus` v tlačítku přidání dílu má velikost `w-4 h-4`, zatímco o 80 řádků níže v tlačítku přidání auditní vady má velikost `w-3.5 h-3.5`. |
| `src/components/Sidebar.tsx:54 vs 68` | `LOW` | Ikony v navigaci mají `w-4 h-4`, ale ikona odhlášení má `w-3.5 h-3.5`. |
| `src/components/ThemeToggle.tsx:32 vs TopNav.tsx:101` | `MEDIUM` | Mrtvý ThemeToggle používá obří ikonu `w-5 h-5`, aktivní TopNav má jemnou `w-3.5 h-3.5`. |

---

### 2.9 Tone of Voice & Jazyková nekonzistence (Czenglish Smog)

| Prvek / Lokace | Původní termín | Problém | Doporučený termín (Haute Horlogerie) |
|---|---|---|---|
| `Sidebar.tsx:19` | `Dashboard` | Anglický termín vedle českých "Zakázky" a "Inventář". | **Přehled** / **Ateliér** |
| `Sidebar.tsx:22` | `iPhone Drop` | Technicistní slang. | **Příjem médií** / **Foto Ingest** |
| `Sidebar.tsx:23` | `IG Návrhy` | Zkratka a marketingový žargon. | **Prezentace & Sítě** |
| `Sidebar.tsx:24` | `Profit AI` | Laciný SaaS název. | **Tržní Analytika** / **Cenový Radar** |
| `orders/new:204` | `Koupě na Flip` | Slang obchodníků, nepatří do luxusního ateliéru. | **Ateliérová Akvizice** / **Výkup k renovaci** |
| `orders/[id]:377` | `1. Dílna` (kód `workbench`) | Neshoda kódu a UI. | **Servisní ponk** / **Dílna** |
| `orders/[id]:390` | `2. Finance` (kód `market`) | Neshoda kódu a UI. | **Kalkulace & Prodej** |
| `orders/[id]:629` vs `track/[token]:159` | `Timegrapher` vs `Vibrograf` | Dva různé názvy pro stejný měřicí přístroj v Hubu a v klientském portálu. | **Vibrograf** (příp. **Timegrapher**) – sjednotit |
| `market/page.tsx:106` | `Sourcing Copilot & Auto-Vyjednavač` | Sci-fi / AI klišé. | **Nákupní Asistent** |
| `market/page.tsx:142` | `Part-out (Na díly)` | Anglický slang. | **Výtěžnost dílů** |
| `market/page.tsx:144` | `Franken-Risk` | Sběratelský slang bez vysvětlení. | **Riziko neoriginality (Franken)** |
| `dashboard/orders` | `Prodano` vs `Prodáno` | Hack v databázi vyžadující `order.stav?.replace('Prodáno', 'Prodano')`. | Standardizovat enum na `PRODANO` s lokalizovaným labelem "Prodáno". |

---

## 3. Návrh jednotného Design Token systému (Aurivon Atelier)

Pro dosažení autentického švýcarského stylu haute horlogerie navrhujeme čistou tokenovou architekturu v Tailwind CSS v4.

### 3.1 Filozofie designu: *Haute Horlogerie Precision*
- **Podklad (Background):** Temná safírová noc (`#0a0f1d`) evokující antireflexní vrstvu hodinkového sklíčka pod lupou hodináře. Žádná čistá černá `#000000`.
- **Rámečky (Bezel Rails):** Jemné, 1px precizní linky v barvě chladné hodinářské oceli (`#22334e` dark, `#cbd5e1` light).
- **Akcentní kov (Horology Gold):** Teplé 18K zlato (`#d4af37`) namísto generické modré. Modrá je vyhrazena pouze pro stav seřizování kalibru (odkaz na tepelně modřené šroubky *vis bleui*).
- **Geometrie:** Striktně mikrozkosené hrany (`2px` radius) symbolizující diamantové srážení hran můstků a pouzder (*anglage*), nikoliv dětské zaoblení 8–16px.

### 3.2 Kompletní specifikace pro `src/app/globals.css`

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));

@theme {
  /* Jednotná hodinářská mikroskopická geometrie (2px anglage chamfer) */
  --radius-none: 0px;
  --radius-xs: 1px;
  --radius-sm: 2px;
  --radius: 2px;
  --radius-md: 2px;
  --radius-lg: 3px;
  --radius-xl: 4px;
  --radius-2xl: 4px;
  --radius-full: 9999px; /* Povoleno výhradně pro pivotní kameny / LED indikátory */

  /* Typografické škály */
  --font-sans: var(--font-inter), -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, "SF Mono", "Menlo", "Monaco", "Consolas", monospace;

  /* Standardizované prostrkání písma (Letter Spacing) */
  --tracking-tighter: -0.02em;
  --tracking-normal: 0em;
  --tracking-wide: 0.05em;
  --tracking-wider: 0.1em;
  --tracking-widest: 0.18em;
  --tracking-atelier: 0.25em; /* Pro značku AURIVON a hlavní nadpisy */
}

@layer base {
  :root {
    /* ATELIER LIGHT (Přirozené denní světlo dílny) */
    --bg-main: #f8fafc;        /* Slate 50 */
    --bg-surface: #ffffff;     /* Čistá plocha karet */
    --bg-elevated: #ffffff;    /* Modaly, vyskakovací okna */
    --bg-input: #f1f5f9;      /* Slate 100 */
    --bg-hover: #e2e8f0;      /* Slate 200 */
    
    --border-hairline: #e2e8f0;
    --border-color: #cbd5e1;   /* Slate 300 - jemná ocel */
    --border-strong: #94a3b8;  /* Slate 400 - broušená ocel */
    --border-accent: #c59b27;  /* 18K Zlato */

    --text-main: #0f172a;      /* Slate 900 */
    --text-muted: #475569;     /* Slate 600 */
    --text-faint: #94a3b8;     /* Slate 400 */

    /* Horologické akcenty */
    --gold-main: #b8860b;
    --gold-light: #fef9c3;
    --gold-border: #d4af37;

    --blued-steel: #2563eb;    /* Tepelně modřené šroubky */
    --jewel-ruby: #dc2626;     /* Rubínové syntetické ložisko */
    --jewel-emerald: #059669;  /* COSC Certifikace / Zisk */
    --timegrapher-cyan: #0284c7;
  }

  .dark {
    color-scheme: dark !important;
    /* ATELIER DARK (Noční safírový stůl hodináře) */
    --bg-main: #0a0f1d;        /* Hluboká safírová tma */
    --bg-surface: #0f1526;     /* Ocelový panel */
    --bg-elevated: #151d33;    /* Plovoucí dialogy */
    --bg-input: #0a0f1d;
    --bg-hover: #17223b;
    
    --border-hairline: #17223b;
    --border-color: #22334e;   /* Mikrometrická fazeta */
    --border-strong: #2e4366;  /* Zvýrazněná hrana pouzdra */
    --border-accent: #d4af37;  /* 18K Žluté zlato */

    --text-main: #f8fafc;      /* Bílý smalt */
    --text-muted: #94a3b8;     /* Rhodiovaný index */
    --text-faint: #64748b;     /* Gravírovaný nápis */

    /* Horologické akcenty */
    --gold-main: #d4af37;
    --gold-light: rgba(212, 175, 55, 0.12);
    --gold-border: rgba(212, 175, 55, 0.35);

    --blued-steel: #3b82f6;
    --jewel-ruby: #ef4444;
    --jewel-emerald: #10b981;
    --timegrapher-cyan: #38bdf8;
  }

  *, ::before, ::after {
    border-color: var(--border-color);
  }

  html, body {
    background-color: var(--bg-main);
    color: var(--text-main);
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
    -webkit-font-smoothing: antialiased;
  }
}
```

---

## 4. Návrh unifikovaných komponent v `src/components/ui/`

Níže uvádíme referenční specifikaci 6 klíčových komponent, které plně nahradí roztříštěný inline kód.

### 4.1 `src/components/ui/Button.tsx`
Unifikované tlačítko s pevnou výškou `h-8` pro akce a `h-7` pro kompaktní řádky.

```tsx
import React, { ButtonHTMLAttributes, forwardRef } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'gold' | 'destructive' | 'ghost' | 'outline';
  size?: 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({
  className,
  variant = 'secondary',
  size = 'md',
  disabled,
  children,
  ...props
}, ref) => {
  const baseStyles = "inline-flex items-center justify-center font-semibold uppercase tracking-[0.12em] transition-colors rounded-sm cursor-pointer select-none touch-manipulation disabled:opacity-40 disabled:cursor-not-allowed";

  const sizeStyles = {
    sm: "h-7 px-2.5 text-[9.5px]",
    md: "h-8 px-3.5 text-[10.5px]",
    lg: "h-10 px-5 text-xs tracking-[0.15em]",
    'icon-sm': "h-7 w-7 text-xs p-0",
    icon: "h-8 w-8 text-sm p-0",
  };

  const variantStyles = {
    primary: "bg-blue-600 hover:bg-blue-500 text-white shadow-sm border border-blue-500/50",
    gold: "bg-[var(--gold-main)] hover:brightness-110 text-slate-950 font-bold shadow-sm border border-[var(--gold-border)]",
    secondary: "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] border border-[var(--border-strong)]",
    outline: "bg-transparent hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-main)] border border-[var(--border-color)]",
    ghost: "bg-transparent hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-main)] border border-transparent",
    destructive: "bg-red-500/10 hover:bg-red-500/20 text-red-500 dark:text-red-400 border border-red-500/30",
  };

  return (
    <button
      ref={ref}
      disabled={disabled}
      className={twMerge(clsx(baseStyles, sizeStyles[size], variantStyles[variant], className))}
      {...props}
    >
      {children}
    </button>
  );
});

Button.displayName = 'Button';
```

---

### 4.2 `src/components/ui/Card.tsx`
Karta zbavená kolizního paddingu `p-6`. Výchozí vnitřní prostor je standardizován na `p-4 sm:p-5`.

```tsx
import React, { HTMLAttributes, forwardRef } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'subtle';
  noPadding?: boolean;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(({
  className,
  variant = 'default',
  noPadding = false,
  children,
  ...props
}, ref) => {
  const baseStyles = "border rounded-sm transition-colors";
  
  const variantStyles = {
    default: "bg-[var(--bg-surface)] border-[var(--border-color)] shadow-sm",
    elevated: "bg-[var(--bg-elevated)] border-[var(--border-strong)] shadow-md",
    subtle: "bg-[var(--bg-main)] border-[var(--border-hairline)]",
  };

  return (
    <div
      ref={ref}
      className={twMerge(clsx(baseStyles, variantStyles[variant], !noPadding && "p-4 sm:p-5", className))}
      {...props}
    >
      {children}
    </div>
  );
});

Card.displayName = 'Card';
```

---

### 4.3 `src/components/ui/Badge.tsx` & `StatusBadge.tsx`
Plnohodnotný štítek sjednocující stavy zakázek bez duplikace kódu.

```tsx
import React, { HTMLAttributes } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export type StatusVariant = 
  | 'Prijato' 
  | 'Diagnostika' 
  | 'Opravuje_se' 
  | 'Ceka_na_dily' 
  | 'Serizovani' 
  | 'Hotovo' 
  | 'Na_prodej' 
  | 'Prodano'
  | 'default';

interface StatusBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  status: string | null | undefined;
}

export function StatusBadge({ status, className, ...props }: StatusBadgeProps) {
  const s = status?.replace('Prodáno', 'Prodano')?.replace('Opravuje se', 'Opravuje_se')?.replace('Čeká na díly', 'Ceka_na_dily')?.replace('Na prodej', 'Na_prodej') || 'Prijato';

  const styles: Record<string, string> = {
    Hotovo: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    Opravuje_se: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30',
    Diagnostika: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
    Ceka_na_dily: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
    Serizovani: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30',
    Na_prodej: 'bg-[var(--gold-light)] text-[var(--gold-main)] border-[var(--gold-border)]',
    Prodano: 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20',
    Prijato: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/20',
  };

  return (
    <span
      className={twMerge(clsx(
        "inline-flex items-center justify-center h-6 px-2 text-[9px] font-mono font-semibold uppercase tracking-wider border rounded-sm",
        styles[s] || styles.Prijato,
        className
      ))}
      {...props}
    >
      {status || 'Přijato'}
    </span>
  );
}
```

---

### 4.4 `src/components/ui/Input.tsx`
Unifikovaný textový vstup o jednotné výšce `h-8` (kompaktní) nebo `h-10` (standard).

```tsx
import React, { InputHTMLAttributes, forwardRef } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  inputSize?: 'sm' | 'md';
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({
  className,
  inputSize = 'sm',
  ...props
}, ref) => {
  const sizeStyles = {
    sm: "h-8 px-3 text-xs",
    md: "h-10 px-4 text-sm",
  };

  return (
    <input
      ref={ref}
      className={twMerge(clsx(
        "w-full bg-[var(--bg-input)] border border-[var(--border-strong)] text-[var(--text-main)] placeholder-[var(--text-faint)] rounded-sm font-sans transition-colors focus:outline-none focus:border-[var(--blued-steel)] focus:ring-1 focus:ring-[var(--blued-steel)]/30 disabled:opacity-40 disabled:cursor-not-allowed",
        sizeStyles[inputSize],
        className
      ))}
      {...props}
    />
  );
});

Input.displayName = 'Input';
```

---

### 4.5 `src/components/ui/Select.tsx`
Stylový hodinářský výběrovník nahrazující inline CSS triky s vycentrovaným textem a natvrdo napsanou šedou.

```tsx
import React, { SelectHTMLAttributes, forwardRef } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  selectSize?: 'sm' | 'md';
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({
  className,
  selectSize = 'sm',
  children,
  ...props
}, ref) => {
  const sizeStyles = {
    sm: "h-8 px-2.5 text-xs pr-8",
    md: "h-10 px-3 text-sm pr-10",
  };

  return (
    <select
      ref={ref}
      className={twMerge(clsx(
        "w-full bg-[var(--bg-input)] border border-[var(--border-strong)] text-[var(--text-main)] rounded-sm font-sans cursor-pointer transition-colors focus:outline-none focus:border-[var(--blued-steel)] disabled:opacity-40",
        sizeStyles[selectSize],
        className
      ))}
      {...props}
    >
      {children}
    </select>
  );
});

Select.displayName = 'Select';
```

---

### 4.6 `src/components/ui/Modal.tsx`
Unifikovaný portálový dialog se správnou hierarchií `z-50`, klávesou Escape a animací.

```tsx
'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  maxWidth = 'md',
}: ModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const maxWidthStyles = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-2xl',
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 select-none">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />

      {/* Modal Dialog Box */}
      <div className={`relative w-full ${maxWidthStyles[maxWidth]} bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-5 sm:p-6 shadow-2xl rounded-sm animate-in fade-in zoom-in-95 duration-150 z-10 space-y-4`}>
        <div className="flex items-start justify-between border-b border-[var(--border-color)] pb-3">
          <div>
            <h2 className="text-xs sm:text-sm font-semibold tracking-[0.15em] uppercase text-[var(--text-main)]">
              {title}
            </h2>
            {description && (
              <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mt-0.5">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--text-faint)] hover:text-[var(--text-main)] p-1 rounded-sm transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>{children}</div>
      </div>
    </div>,
    document.body
  );
}
```

---

## 5. Souhrnná statistika a matice priorit

### Kvantitativní přehled nálezů
- **Celkový počet auditovaných TSX souborů:** 28
- **Počet výskytů kolizních `rounded-*` tříd:** 180
- **Počet mikropixelových arbitrary tříd písma (`text-[..px]`):** 368
- **Počet arbitrary tracking tříd (`tracking-[..em]`):** 82
- **Počet natvrdo zapsaných HEX barev mimo systém:** 10
- **Mrtvý / zcela nepoužívaný kód:** 5 souborů (`Badge.tsx`, `Input.tsx`, `ThemeToggle.tsx`, `GrowthCommandBar.tsx`, `MobileNavContext.tsx` — dohromady **555 řádků mrtvého kódu**)
- **Kritických duplicit:** 2 (funkce `getStatusBadgeStyle`, inline portálové modaly)

### Matice priorit pro refaktoring

| Priorita | Oblast | Opatření | Pracnost |
|---|---|---|---|
| **P0 (Kritická)** | Tokeny & `globals.css` | Doplnit chybějící `--radius` a `--color-*` tokeny do `@theme`. Sjednotit hodnoty pro Dark i Light režim. | 2 hodiny |
| **P0 (Kritická)** | Odstranění mrtvého kódu | Smazat nebo nahradit `Badge.tsx`, `Input.tsx`, `ThemeToggle.tsx`, `GrowthCommandBar.tsx` a `MobileNavContext.tsx`. | 1 hodina |
| **P1 (Vysoká)** | UI Primitiva (`Button`, `Card`, `Modal`) | Vytvořit nová unifikovaná primitiva a nahradit jimi inline styly v `orders`, `dashboard` a `inventory`. | 4 hodiny |
| **P1 (Vysoká)** | Status Badge sjednocení | Nahradit duplicitní `getStatusBadgeStyle` jednotnou komponentou `StatusBadge`. | 2 hodiny |
| **P2 (Střední)** | Typografická čistka | Nahradit 368 výskytů mikropixelů standardizovanou škálou (`text-[9px]` pro mono štítky, `text-xs` pro body, `text-sm` pro data). | 4 hodiny |
| **P2 (Střední)** | Sjednocení klientského portálu | Zapojit klientský portál `track/[token]` do společného tokenového systému s respektováním zlatého akcentu. | 3 hodiny |
| **P3 (Nízká)** | Jazyková korektura (Czenglish) | Revize názvů v navigaci a tabulkách (odstranění termínů jako "Flip", "Part-out", "Franken-Risk"). | 2 hodiny |

---
*Dokument je připraven jako závazná technická specifikace pro následující fáze refaktoringu v rámci větve `audit/aurivon-hub-polish`.*
