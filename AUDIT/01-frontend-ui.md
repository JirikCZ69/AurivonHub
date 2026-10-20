# Frontend & UI Accessibility Audit — Aurivon Hub
**Projekt:** Aurivon Atelier (`C:\Aurivon\Aurivon Hub`)  
**Datum auditu:** 20. října 2026  
**Auditor:** Frontend & UI Accessibility Auditor (AI Subagent)  
**Rozsah auditu:** Responzivita, Layout & PWA, Přístupnost (WCAG 2.1 AA), Výkon & Assety, Kvalita animací & Lightbox  

---

## Manažerské shrnutí
Audit klientské části Aurivon Hubu odhalil celou řadu pokročilých designových prvků specifických pro švýcarskou horologii (Swiss luxury aesthetic, precizní Timegrapher layouty, integrace FFmpeg střižny). Zároveň však identifikoval několik závažných architektonických bariér, které zcela znemožňují běžné používání na mobilních zařízeních (zejména na výšku), hrubě porušují standardy přístupnosti WCAG 2.1 na úrovni AA a způsobují zbytečný layout thrashing a kaskádové renderování.

Klíčové nalezené vady:
1. **Tvrdé zablokování orientace (Orientation Lockout):** Celoobrazovkový overlay `OrientationGuard` nekompromisně uzamyká aplikaci při zobrazení na výšku na telefonech a tabletech.
2. **Destrukce viewportu v `DashboardShell`:** Statické postranní bezely o šířce 3.25rem (52px na každé straně) spolu s nesbalitelným bočním panelem (240px) ponechávají na displeji iPhonu o šířce 390px pouhých 46px pro veškerý obsah.
3. **Kritická nepřístupnost barevného schématu:** Token `--text-faint` v obou režimech selhává v kontrastním poměru (2.62:1 ve světlém a 3.72:1 v tmavém režimu oproti normě 4.5:1). Odznaky stavů jsou ve světlém režimu prakticky neviditelné (kontrast až 1.78:1).
4. **Porušení WCAG 1.4.4:** Viewport metadata zakazují zoomování (`userScalable: false`), čímž diskvalifikují uživatele se zrakovým znevýhodněním.
5. **Nekontrolovaný Lightbox:** Absence ohraničení při posunu (pan) umožňuje odsunout fotografii mimo obrazovku, chybí podpora double-tapu a HUD prvky na mobilu zakrývají střed prohlíženého snímku.

---

## 1. Responzivita, Layout a PWA

### 1.1 Tvrdý zámek orientace blokující zobrazení na výšku
- **Soubor a řádek:** `src/components/OrientationGuard.tsx:18-22, 36-61`
- **Závažnost:** `CRITICAL`
- **Popis a dopad:**  
  Komponenta `OrientationGuard` při detekci displeje s šířkou nebo výškou $\le 900\,\text{px}$ a orientací `portrait` renderuje přes celou obrazovku blokující vrstvu se z-indexem `999999` ("Otočte telefon na šířku. Landscape Only Mode"). Uživatel s telefonem v přirozené poloze na výšku nemůže systém vůbec používat.  
  Podmínka `window.innerHeight <= 900` navíc způsobí falešnou blokaci i na desktopech a noteboocích, pokud má uživatel zmenšené okno prohlížeče nebo vertikální monitor.  
  *Porušení normy:* WCAG 1.3.4 (Orientation – Level AA: Obsah nesmí omezovat zobrazení a ovládání na jedinou orientaci, pokud to není nezbytně nutné).
- **Konkrétní návrh opravy:**  
  Nahradit blokující overlay plně responzivním rozhraním, které se přizpůsobí portrait i landscape režimu. Pokud je landscape doporučen pro specifický ponk, použít pouze jemný dismissable banner.

```tsx
// src/components/OrientationGuard.tsx
'use client';
import { useState, useEffect } from 'react';
import { Smartphone, X } from 'lucide-react';

export function OrientationGuard() {
  const [dismissed, setDismissed] = useState(false);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    const check = () => {
      const isPhonePortrait = window.innerWidth <= 500 && window.matchMedia('(orientation: portrait)').matches;
      setShowTip(isPhonePortrait);
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  if (!showTip || dismissed) return null;

  return (
    <aside 
      aria-label="Tip k orientaci displeje"
      className="fixed bottom-3 left-3 right-3 z-40 bg-[var(--bg-card)] border border-blue-500/40 p-3 shadow-xl rounded-sm flex items-center justify-between gap-3 text-xs"
    >
      <div className="flex items-center gap-2 text-[var(--text-main)]">
        <Smartphone className="w-4 h-4 text-blue-400 rotate-90 flex-shrink-0" />
        <span>Pro detailní Timegrapher a Workbench tabulky doporučujeme otočit na šířku.</span>
      </div>
      <button 
        type="button" 
        onClick={() => setDismissed(true)}
        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-main)] touch-manipulation"
        aria-label="Zavřít doporučení"
      >
        <X className="w-4 h-4" />
      </button>
    </aside>
  );
}
```

---

### 1.2 Pevné boční bezely v `DashboardShell` ořezávající mobilní displej
- **Soubor a řádek:** `src/components/DashboardShell.tsx:11-23, 42-54`
- **Závažnost:** `CRITICAL`
- **Popis a dopad:**  
  `DashboardShell.tsx` renderuje na mobilních zařízeních (`lg:hidden`) dva postranní prázdné sloupce se stylem `width: max(3.25rem, env(safe-area-inset-left, 3.25rem))`.  
  Na standardním iPhonu (šířka 390px na výšku) zaberou tyto sloupce $2 \times 52\,\text{px} = 104\,\text{px}$, tedy více než čtvrtinu displeje. V kombinaci s pevnou šířkou bočního menu (240px) zůstává na tělo aplikace pouhých 46px. Dochází k extrémnímu ořezu obsahu a překrývání tlačítek.
- **Konkrétní návrh opravy:**  
  Odstranit dekorativní fixní bezely a bezpečné zóny (safe areas) aplikovat standardními CSS proměnnými pouze jako vnitřní odsazení (`padding`) v landscape režimu.

```tsx
// src/components/DashboardShell.tsx
export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh w-full bg-[var(--bg-main)] flex flex-row select-none sm:select-auto transition-colors duration-200">
      {/* Sidebar - na mobilu jako vysouvací Drawer, na desktopu fixní */}
      <Sidebar />

      {/* Hlavní pracovní plocha */}
      <div className="flex-1 flex flex-col min-w-0 h-dvh overflow-hidden relative">
        <TopNav />
        <main 
          id="main-content"
          tabIndex={-1}
          className="flex-1 w-full overflow-y-auto overflow-x-hidden bg-[var(--bg-main)] focus:outline-none overscroll-contain"
          style={{
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
```

---

### 1.3 Absence responzivního mobilního menu a nevyužitý `MobileNavContext`
- **Soubor a řádek:** `src/components/Sidebar.tsx:28`, `src/components/MobileNavContext.tsx:1-26`
- **Závažnost:** `CRITICAL`
- **Popis a dopad:**  
  Třída `Sidebar` má tvrdě zakódovanou šířku `w-60` (240px) a je trvale vykreslena vedle obsahu. V projektu sice existuje kontext `MobileNavContext.tsx`, ale není nikde importován ani použit. Na displeji telefonu (390x844 i 844x390) zabírá navigace podstatnou část šířky, což stlačuje tabulky i formuláře do nepoužitelného stavu.
- **Konkrétní návrh opravy:**  
  Skrýt boční panel na malých displejích (`hidden lg:flex`), přidat do `TopNav.tsx` hamburger tlačítko a na mobilu zobrazovat navigaci jako vysouvací overlay (Drawer) s možností zavření dotykem či klávesou Esc.

```tsx
// src/components/Sidebar.tsx
'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMobileNav } from '@/components/MobileNavContext';
import { LayoutDashboard, Watch, Boxes, TrendingUp, LogOut, Film, Smartphone, X } from 'lucide-react';

export function Sidebar() {
  const pathname = usePathname();
  const { isOpen, setIsOpen } = useMobileNav();

  const links = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Zakázky', href: '/orders', icon: Watch },
    { name: 'Inventář', href: '/inventory', icon: Boxes },
    { name: 'iPhone Drop', href: '/drop', icon: Smartphone },
    { name: 'IG Návrhy', href: '/media', icon: Film },
    { name: 'Profit AI', href: '/market', icon: TrendingUp },
  ];

  const content = (
    <aside className="w-60 bg-[var(--bg-card)] border-r border-[var(--border-color)] flex flex-col h-full flex-shrink-0 relative select-none">
      <div className="h-16 flex items-center justify-between px-6 border-b border-[var(--border-color)]">
        <h1 className="text-[13px] font-light tracking-[0.3em] text-[var(--text-main)] uppercase">Aurivon</h1>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
          <button 
            type="button" 
            onClick={() => setIsOpen(false)} 
            className="lg:hidden p-1 text-[var(--text-muted)] hover:text-[var(--text-main)]"
            aria-label="Zavřít menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto py-3 flex flex-col gap-1 px-3">
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = pathname === link.href || (link.href !== '/dashboard' && pathname?.startsWith(link.href + '/'));
          return (
            <Link
              key={link.name}
              href={link.href}
              onClick={() => setIsOpen(false)}
              className={`flex items-center gap-3 px-3.5 py-2.5 text-[11px] tracking-[0.15em] uppercase border transition-colors ${
                isActive 
                  ? "bg-blue-600/10 border-blue-500/40 text-blue-500 dark:text-blue-400 font-semibold" 
                  : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]"
              }`}
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span>{link.name}</span>
            </Link>
          );
        })}
      </nav>
      <div className="p-3 border-t border-[var(--border-color)]">
        <Link href="/" className="flex items-center gap-3 px-3 py-2 text-[10px] tracking-widest uppercase text-[var(--text-muted)] hover:text-red-400 transition-colors">
          <LogOut className="w-3.5 h-3.5 flex-shrink-0" />
          <span>Odhlásit se</span>
        </Link>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop statický sidebar */}
      <div className="hidden lg:flex h-full">{content}</div>

      {/* Mobilní vysouvací Drawer s backdropem */}
      {isOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div 
            className="fixed inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in"
            onClick={() => setIsOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 animate-in slide-in-from-left duration-200">
            {content}
          </div>
        </div>
      )}
    </>
  );
}
```

---

### 1.4 Znehybnění stránky globálním `position: fixed` na `html, body`
- **Soubor a řádek:** `src/app/globals.css:70-86`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  V souboru `globals.css` je aplikováno pravidlo:
  ```css
  html, body {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  ```
  Fixní ukotvení kořene dokumentu zabraňuje prohlížeči (zejména Safari na iOS) v nativním odrolování obsahu při vysunutí virtuální klávesnice. Když uživatel klikne do inputu v dolní části formuláře, klávesnice pole zakryje bez možnosti posuvu.
- **Konkrétní návrh opravy:**  
  Použít standardní flexboxovou strukturu založenou na jednotkách `100dvh` (dynamic viewport height), která automaticky reaguje na systémové lišty a klávesnici.

```css
/* src/app/globals.css */
html, body {
  min-height: 100dvh;
  margin: 0;
  padding: 0;
  background-color: var(--bg-main);
  color: var(--text-main);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
```

---

### 1.5 Potlačení horizontálního přetečení u tabulky zakázek
- **Soubor a řádek:** `src/app/(dashboard)/orders/page.tsx:151-153`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Obalovací kontejner tabulky má třídu `overflow-x-hidden`. Tabulka má minimální obsahovou šířku cca 450px. Na menších telefonech jsou sloupce "Stav" a "Akce" oříznuty, aniž by měl uživatel možnost tabulku posunout.
- **Konkrétní návrh opravy:**  
  Nahradit `overflow-x-hidden` za `overflow-x-auto` a doplnit indikátor rolovatelnosti na mobilu.

```tsx
// src/app/(dashboard)/orders/page.tsx:152
<div className="w-full overflow-x-auto focus:outline-none" tabIndex={0} role="region" aria-label="Tabulka zakázek">
  <table className="w-full text-left border-collapse min-w-[420px]">
```

---

### 1.6 Layout thrashing a ne-pasivní touch listeners v `IOSPwaShield`
- **Soubor a řádek:** `src/components/IOSPwaShield.tsx:28-35, 84-86, 92`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  1. Řádek 30: `void target.offsetWidth;` při každém dotyku vynucuje synchronní reflow celého layoutu (layout thrashing), což způsobuje znatelné záseky animací na mobilních procesorech.
  2. Řádek 92: `window.addEventListener('touchmove', handleTouchMove, { passive: false });` registruje ne-pasivní globální posluchač na úrovni celého okna. Tím zneplatňuje hardwarovou akceleraci posuvu a vede ke stutteringu.
  3. Řádky 84-86: Volání `e.preventDefault()` při pohybu mimo `.overflow-y-auto` blokuje i legitimní horizontální gesta u tabulek a karuselů.
- **Konkrétní návrh opravy:**  
  Odstranit nucený reflow a přepnout touchmove posluchače na pasivní režim:

```tsx
// src/components/IOSPwaShield.tsx
const handlePointerDown = (e: PointerEvent) => {
  if (e.pointerType === 'mouse') return;
  const target = (e.target as HTMLElement | null)?.closest(
    'button, a, [role="button"], .clickable, [data-clickable]'
  ) as HTMLElement | null;
  if (!target) return;

  target.classList.remove('tap-fancy-effect');
  requestAnimationFrame(() => {
    target.classList.add('tap-fancy-effect');
  });
};

// V useEffect:
window.addEventListener('touchmove', handleTouchMove, { passive: true });
```

---

## 2. Přístupnost (Accessibility & WCAG 2.1 AA)

### 2.1 Zákaz zoomování uživatelem ve viewport metadatech
- **Soubor a řádek:** `src/app/layout.tsx:20-27`
- **Závažnost:** `CRITICAL`
- **Popis a dopad:**  
  Objekt `viewport` zakazuje změnu měřítka:
  ```ts
  export const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    maximumScale: 1,
    userScalable: false,
    viewportFit: "cover",
  };
  ```
  Uživatelé se zrakovým postižením nemohou stránku přiblížit gestem pinch-to-zoom.  
  *Porušení normy:* WCAG 2.1 Kritérium 1.4.4 (Resize Text – Level AA).
- **Konkrétní návrh opravy:**  
  Odstranit `maximumScale: 1` a `userScalable: false`.

```ts
// src/app/layout.tsx
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0f1d" },
  ],
};
```

---

### 2.2 Nedostatečný kontrast textového tokenu `--text-faint` v obou režimech
- **Soubor a řádek:** `src/app/globals.css:41, 61`
- **Závažnost:** `CRITICAL`
- **Popis a dopad:**  
  - **Světlý režim:** `--text-faint: #8ea3b8` na `--bg-card: #ffffff` má kontrastní poměr **2.62 : 1**.
  - **Tmavý režim:** `--text-faint: #64748b` na `--bg-card: #0f1523` má kontrastní poměr **3.72 : 1**.  
  Obě hodnoty nesplňují minimální požadavek WCAG AA, který činí **4.5 : 1** pro normální text. Vzhledem k tomu, že `--text-faint` je použit u desítek popisků formulářů, subheaderů a doplňujících informací, je značná část textu pro uživatele s horším zrakem nečitelná.
- **Konkrétní návrh opravy:**  
  Upravit barevné tokeny tak, aby bezpečně překračovaly poměr 4.5:1.

```css
/* src/app/globals.css */
:root {
  --text-main: #0f172a;      /* Contrast > 14:1 */
  --text-muted: #475569;     /* Slate-600, Contrast 6.1:1 */
  --text-faint: #475569;     /* Zvýšeno ze slate-400 na slate-600, Contrast 6.1:1 */
  --border-color: #cbd5e1;   /* Slate-300 */
}

.dark {
  --text-main: #ffffff;      /* Contrast > 16:1 */
  --text-muted: #94a3b8;     /* Slate-400, Contrast 6.5:1 */
  --text-faint: #94a3b8;     /* Zvýšeno ze slate-500 na slate-400, Contrast 6.5:1 */
  --border-color: #22334e;
}
```

---

### 2.3 Nečitelné odznaky stavů a komponenta `Badge` ve světlém režimu
- **Soubor a řádek:** `src/components/ui/Badge.tsx:10-15`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Komponenta `Badge` má pevně definované barvy:
  ```ts
  success: 'border-emerald-500/50 text-emerald-400 bg-emerald-950/20',
  danger: 'border-red-500/50 text-red-400 bg-red-950/20',
  warning: 'border-orange-500/50 text-orange-400 bg-orange-950/20'
  ```
  Ve světlém režimu má text `#34d399` (`emerald-400`) na bílém podkladu kontrastní poměr **1.78 : 1** a `orange-400` poměr **1.9 : 1**. Odznaky jsou ve světlém režimu prakticky neviditelné.
- **Konkrétní návrh opravy:**  
  Přidat specifické třídy pro světlý režim a zachovat svěží odstíny pro tmavý režim.

```tsx
// src/components/ui/Badge.tsx
export function Badge({ children, variant = 'default', className = '' }: BadgeProps) {
  const variants = {
    default: 'border-[var(--border-strong)] bg-[var(--bg-main)] text-[var(--text-main)]',
    success: 'border-emerald-400 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/40',
    danger: 'border-red-400 dark:border-red-500/50 text-red-800 dark:text-red-300 bg-red-100 dark:bg-red-950/40',
    warning: 'border-amber-400 dark:border-amber-500/50 text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/40'
  };

  return (
    <span className={`text-[10px] uppercase font-mono tracking-[0.15em] border px-2.5 py-1 rounded-sm font-semibold ${variants[variant]} ${className}`}>
      {children}
    </span>
  );
}
```

---

### 2.4 Chybějící propojení formulářových prvků s popisky (`<label htmlFor>` & `id`)
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:210-274`, `src/app/(dashboard)/orders/[id]/page.tsx:404-482`, `src/app/page.tsx:15-22`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Všechny hlavní formuláře používají vizuální `<label>`, který však postrádá atribut `htmlFor`, a příslušný input nemá `id`. Asistenční technologie (VoiceOver, NVDA) nedokáží přečíst, jaký údaj má uživatel vyplnit.  
  *Porušení normy:* WCAG 1.3.1 (Info and Relationships) a WCAG 4.1.2 (Name, Role, Value).
- **Konkrétní návrh opravy:**  
  Přiřadit ke všem formulářovým prvkům sémantické ID a spárovat je s `htmlFor`.

```tsx
// Příklad opravy v src/app/(dashboard)/orders/new/page.tsx
<div>
  <label htmlFor="order-brand" className="block text-xs font-semibold uppercase tracking-[0.15em] text-[var(--text-muted)] mb-1.5">
    Značka hodinek
  </label>
  <input 
    id="order-brand"
    required 
    type="text" 
    value={znacka} 
    onChange={e => setZnacka(e.target.value)} 
    className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-blue-500 rounded-sm" 
  />
</div>
```

---

### 2.5 Náhrada sémantických tlačítek klikacími `div` elementy
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:282-286`, `src/components/TopNav.tsx:115`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  V `PhotoGallery.tsx` jsou náhledy fotografií realizovány jako:
  ```tsx
  <div onClick={() => setLightboxIndex(idx)} className="...">
  ```
  Prvek není přístupný pomocí klávesy Tab, nelze jej aktivovat klávesou Enter ani mezerníkem a asistenční technologie jej neohlásí jako interaktivní prvek.
- **Konkrétní návrh opravy:**  
  Použít sémantický `<button>` s popisem fotografie v `aria-label`.

```tsx
// src/components/PhotoGallery.tsx:282
<button
  type="button"
  key={photo.id}
  onClick={() => setLightboxIndex(idx)}
  aria-label={`Otevřít fotografii #${idx + 1} ve velkém rozlišení`}
  className="group relative aspect-square overflow-hidden rounded-sm border border-[var(--border-strong)] bg-zinc-950 cursor-pointer shadow-sm hover:border-blue-500/60 focus-visible:ring-2 focus-visible:ring-blue-500 text-left transition-all touch-manipulation"
>
```

---

### 2.6 Chybějící ARIA stavy u přepínačů, záložek a dropdownů
- **Soubor a řádek:** `src/app/(dashboard)/orders/new/page.tsx:7-51`, `src/app/(dashboard)/orders/[id]/page.tsx:13-40, 367-392`, `src/components/TopNav.tsx:45-57`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  1. `CustomToggle` vizuálně simuluje checkbox, ale čtečka jej hlásí jako obyčejné tlačítko bez informace, zda je aktivní.
  2. Záložky (Dílna vs. Finance v detailu zakázky) nemají roli `role="tab"` ani stav `aria-selected`.
  3. Tlačítko pro stav služeb v `TopNav` nemá `aria-expanded` ani `aria-haspopup="true"`.
- **Konkrétní návrh opravy:**  
  Doplnit ARIA atributy:

```tsx
// src/app/(dashboard)/orders/[id]/page.tsx
const CustomToggle = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <button 
    type="button"
    role="checkbox"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`flex items-center gap-2.5 p-2.5 border transition-all text-left min-w-0 touch-manipulation rounded-sm ${
      checked ? 'bg-blue-600/15 border-blue-500 text-blue-500 dark:text-blue-400 font-semibold' : 'bg-[var(--bg-main)] border-[var(--border-strong)] text-[var(--text-muted)]'
    }`}
  >
    <span className={`w-4 h-4 flex-shrink-0 flex items-center justify-center border rounded-sm ${checked ? 'border-blue-500 bg-blue-600/30' : 'border-[var(--border-strong)] bg-[var(--bg-card)]'}`}>
      {checked && <Check className="w-3 h-3 text-blue-500 dark:text-blue-400" />}
    </span>
    <span className="text-xs uppercase font-semibold tracking-wider select-none truncate">{label}</span>
  </button>
);
```

---

### 2.7 Absence focus trapu a správy fokusu v modálních oknech
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:324-468`, `src/app/(dashboard)/inventory/page.tsx:295-330`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Při otevření Lightboxu fotografií nebo dialogu pro výdej součástek do zakázky (`inventory/page.tsx`) není fokus přesunut do modálu a chybí uzamčení fokusu (focus trap). Uživatel mačkající klávesu Tab tabuje po elementech na pozadí pod modálem. Dialogu v inventáři navíc chybí možnost zavření klávesou Escape.
- **Konkrétní návrh opravy:**  
  Nastavit `role="dialog"`, `aria-modal="true"`, zachytávat klávesu Escape a zajistit focus trap.

```tsx
// src/app/(dashboard)/inventory/page.tsx
useEffect(() => {
  if (!assignModal.isOpen) return;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setAssignModal({ isOpen: false, part: null });
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}, [assignModal.isOpen]);
```

---

### 2.8 Nepřístupné blokující dialogy `window.confirm` a `window.prompt`
- **Soubor a řádek:** `src/app/(dashboard)/dashboard/page.tsx:61`, `src/app/(dashboard)/orders/page.tsx:58`, `src/components/PhotoGallery.tsx:79`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  Použití `const qty = prompt("Kolik kusů bylo dokoupeno?");` a `window.confirm(...)` blokuje hlavní vlákno javascriptového runtime, nelze je vizuálně přizpůsobit stylu aplikace a na mobilních PWA zařízeních v iOS Safari se často chovají nestabilně.
- **Konkrétní návrh opravy:**  
  Nahradit blokující systémová okna přístupným interním dialogem (např. pomocí Radix Dialog primitiv nebo in-app modálu).

---

### 2.9 Nečitelné mikro-fonty pod 9px
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:301`, `src/app/(dashboard)/orders/[id]/page.tsx:647, 658, 669`, `src/components/TopNav.tsx:70, 80`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  V Timegrapheru, odznacích a galerii se nachází písmo velikosti `text-[7.5px]`, `text-[8px]` a `text-[8.5px]`. Na mobilních displejích a větších monitorech s vyšší vzdáleností očí je text zcela nečitelný.
- **Konkrétní návrh opravy:**  
  Stanovit minimální velikost písma v projektu na 10px (`text-[10px]`) pro technické mikro-štítky a 12px (`text-xs`) pro veškeré popisky.

---

## 3. Výkon, Assety a Kód

### 3.1 Použití neoptimalizovaného tagu `<img>` místo `next/image`
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:287, 452`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Náhledová mřížka fotografií v `PhotoGallery.tsx` načítá originální obrázky přímo přes `<img src={photo.url_cesta} />`. Jelikož fotografie hodinek jsou z iPhonu nahrávány v plném rozlišení (12 až 48 MPx, 5-15 MB soubor), zobrazení mřížky s 10 snímky znamená stažení přes 80 MB nekomprimovaných dat. To vede k drastickému propadu metriky LCP, přetížení mobilních dat i paměti zařízení.
- **Konkrétní návrh opravy:**  
  Pro galerijní mřížku použít optimalizovanou komponentu `Image` z `next/image` s definovanými `sizes`.

```tsx
// src/components/PhotoGallery.tsx:287
import Image from 'next/image';

<div className="relative w-full h-full">
  <Image
    src={photo.url_cesta}
    alt={`Fotografie hodinek #${idx + 1} - ${photo.typ || 'detail'}`}
    fill
    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
    className="object-cover group-hover:scale-105 transition-transform duration-300"
    loading="lazy"
  />
</div>
```

---

### 3.2 Kaskádové překreslování (Synchronní setState v useEffect)
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:46`, `src/components/TopNav.tsx:12`, `src/components/ThemeToggle.tsx:10`, `src/app/(dashboard)/inventory/page.tsx:52`, `src/app/(dashboard)/media/page.tsx:128`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Volání `setMounted(true)` nebo `setIsDark(...)` synchronně v těle `useEffect` způsobuje okamžitý kaskádový render hned po prvním vykreslení. React 19 a ESLint flagují tuto chybu jako `react-hooks/set-state-in-effect`. Vede k nárůstu TBT (Total Blocking Time) a poblikávání rozhraní.
- **Konkrétní návrh opravy:**  
  Nahradit synchronní efekty přímou reaktivní inicializací nebo využitím CSS tříd na elementu `<html>`.

```tsx
// src/components/TopNav.tsx
// Místo synchronního setIsDark v useEffect číst stav bez kaskádového renderu:
const [isDark, setIsDark] = useState(() => {
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark');
  }
  return true;
});
```

---

### 3.3 Chyba Temporal Dead Zone (TDZ) v `PhotoGallery.tsx`
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:110, 112, 114, 125, 129, 137`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  V `useEffect` pro ovládání klávesnice (řádky 102-123) jsou volány funkce `handleZoomIn()`, `handleZoomOut()` a `handleResetZoom()`. Tyto funkce jsou však níže v souboru deklarovány jako konstantní arrow funkce (`const handleZoomIn = () => ...`). Při kompilaci Turbopackem / ESLintem dochází k chybě `Cannot access variable before it is declared` (TDZ).
- **Konkrétní návrh opravy:**  
  Přemístit deklarace funkcí pomocí `useCallback` nad daný `useEffect`.

```tsx
// src/components/PhotoGallery.tsx
const handleZoomIn = useCallback(() => {
  setZoom((prev) => Math.min(4, Number((prev + 0.5).toFixed(1))));
}, []);

const handleZoomOut = useCallback(() => {
  setZoom((prev) => {
    const next = Math.max(1, Number((prev - 0.5).toFixed(1)));
    if (next === 1) setPan({ x: 0, y: 0 });
    return next;
  });
}, []);

const handleResetZoom = useCallback(() => {
  setZoom(1);
  setPan({ x: 0, y: 0 });
}, []);

// Následně volat v useEffect:
useEffect(() => {
  // onKeyDown listener ...
}, [lightboxIndex, photos.length, zoom, handleZoomIn, handleZoomOut, handleResetZoom]);
```

---

### 3.4 Duplicitní PWA a meta tagy v `layout.tsx`
- **Soubor a řádek:** `src/app/layout.tsx:9-18, 36-44`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  Meta tagy pro PWA (`apple-touch-icon`, `manifest`, `apple-mobile-web-app-capable`) jsou duplicitně uvedeny jak v objektu `metadata`, tak natvrdo zapsány do JSX značky `<head>`. To vyvolává hydratační varování v Next.js 16 a zbytečně zvětšuje HTML payload.
- **Konkrétní návrh opravy:**  
  Všechna metadata centralizovat do exportovaného objektu `metadata` a `<head>` nechat spravovat plně Next.js frameworkem.

---

### 3.5 Mrtvý kód v klientském bundlu
- **Soubor a řádek:** `src/components/ThemeToggle.tsx`, `src/components/MobileNavContext.tsx`
- **Závažnost:** `LOW`
- **Popis a dopad:**  
  Komponenta `ThemeToggle.tsx` (obsahující ESLint chybu) není nikde v aplikaci importována (přepínání témat je implementováno duplicitně přímo v `TopNav.tsx`). Kontext `MobileNavContext.tsx` byl vytvořen, ale nebyl zapojen.
- **Konkrétní návrh opravy:**  
  Zapojit `MobileNavContext` do `DashboardShell` a `Sidebar`, komponentu `ThemeToggle.tsx` buď využít v `TopNav`, nebo odstranit.

---

## 4. Kvalita animací, interakcí a Lightboxu

### 4.1 Nekontrolovaný Pan a trhavý Pinch-to-Zoom v Lightboxu
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:204-227`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  1. Gesto přiblížení prsty (pinch) počítá změnu aditivně: `setZoom(prev => prev + diff * 0.01)`. To je v rozporu s fyzikou přirozeného zoomu, která vyžaduje multiplikativní škálování poměrem vzdáleností prstů. Zoom se chová trhaně a skokově.
  2. Při zoomování má obrázek pevný bod zvětšení na středu okna (`transformOrigin: 'center center'`), takže se nepřibližuje místo mezi prsty uživatele.
  3. Při posunu (pan) zvětšené fotografie chybí jakýkoliv clamping (ohraničení). Uživatel může fotografii tažením posunout zcela mimo viditelnou plochu obrazovky.
- **Konkrétní návrh opravy:**  
  Implementovat ohraničení souřadnic posunu podle aktuálního faktoru zvětšení a multiplikativní přepočet pinch zoomu:

```tsx
// src/components/PhotoGallery.tsx
const handleTouchMove = (e: React.TouchEvent) => {
  if (e.touches.length === 2 && pinchDist !== null) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    const scaleFactor = dist / pinchDist;
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, Number((prev * scaleFactor).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
    setPinchDist(dist);
  } else if (e.touches.length === 1 && zoom > 1 && isDragging) {
    const rawX = e.touches[0].clientX - dragStart.x;
    const rawY = e.touches[0].clientY - dragStart.y;
    // Ohraničení posunu (clamping) podle rozměrů okna a zoomu
    const maxPanX = (window.innerWidth * (zoom - 1)) / 2;
    const maxPanY = (window.innerHeight * (zoom - 1)) / 2;
    setPan({
      x: Math.min(maxPanX, Math.max(-maxPanX, rawX)),
      y: Math.min(maxPanY, Math.max(-maxPanY, rawY)),
    });
  }
};
```

---

### 4.2 Plovoucí postranní HUD překrývající fotografii v Lightboxu na mobilu
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:336-402, 406-440`
- **Závažnost:** `HIGH`
- **Popis a dopad:**  
  Ovládací prvky Lightboxu jsou řešeny jako dva fixní postranní sloupce uprostřed výšky obrazovky (`top-1/2 -translate-y-1/2`).  
  - Levý sloupec (číslo snímku, role, vertikální dok zvětšení, předchozí šipka) má šířku cca 45px.  
  - Pravý sloupec (zavírací křížek, mazání, další šipka) má šířku cca 45px.  
  Na displeji telefonu o šířce 390px zaberou tyto sloupce téměř 100px přímo v horizontálním středu, kde překrývají detaily ciferníku a strojku.
- **Konkrétní návrh opravy:**  
  Na mobilních zařízeních (`sm:hidden`) přesunout ovládací prvky do horní a spodní průhledné lišty.

```tsx
// src/components/PhotoGallery.tsx
{/* Horní lišta pro mobil */}
<div className="absolute top-0 inset-x-0 p-3 flex items-center justify-between sm:hidden z-50 bg-gradient-to-b from-black/80 to-transparent">
  <span className="font-mono text-xs text-zinc-300">
    {lightboxIndex + 1} / {photos.length}
  </span>
  <div className="flex items-center gap-2">
    <button
      type="button"
      onClick={handleResetZoom}
      className="px-2 py-1 bg-black/60 text-xs font-mono rounded text-zinc-200 border border-white/20"
    >
      {Math.round(zoom * 100)}%
    </button>
    <button
      type="button"
      onClick={() => setLightboxIndex(null)}
      className="p-1.5 bg-black/60 rounded-full text-white border border-white/20"
      aria-label="Zavřít"
    >
      <X className="w-5 h-5" />
    </button>
  </div>
</div>
```

---

### 4.3 Absence podpory gesta Double-tap na mobilních zařízeních v Lightboxu
- **Soubor a řádek:** `src/components/PhotoGallery.tsx:455`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  Zvětšení dvojklikem (`onDoubleClick={handleDoubleClick}`) funguje spolehlivě pouze na desktopu s myší. Na iOS a Android zařízeních je událost `dblclick` potlačena css vlastností `touch-action: manipulation`. Uživatelé na telefonu nemají možnost rychlého přiblížení dvojitým poklepáním.
- **Konkrétní návrh opravy:**  
  Implementovat detekci double-tapu sledováním časového intervalu mezi událostmi `touchstart` (< 300ms).

```tsx
// src/components/PhotoGallery.tsx
const lastTapRef = useRef<number>(0);

const handleMobileTouchEnd = (e: React.TouchEvent) => {
  const now = Date.now();
  if (now - lastTapRef.current < 300) {
    // Detekován double-tap
    if (zoom > 1) {
      handleResetZoom();
    } else {
      setZoom(2.5);
    }
    lastTapRef.current = 0;
  } else {
    lastTapRef.current = now;
  }
  handleTouchEnd();
};
```

---

### 4.4 Globální odstranění focus outline bez kontrastní náhrady
- **Soubor a řádek:** `src/app/globals.css:115, 122, 129`, `src/components/ui/Input.tsx:6`
- **Závažnost:** `MEDIUM`
- **Popis a dopad:**  
  V souboru `globals.css` je na aktivních prvcích vynuceno `outline: none !important` a v `Input.tsx` je použito `focus:outline-none focus:border-blue-500`. Změna barvy rámečku o šířce 1px je na tmavém pozadí i na slunci téměř nerozeznatelná. Uživatelé navigující klávesnicí ztrácejí přehled o aktuální pozici fokusu.  
  *Porušení normy:* WCAG 2.4.7 (Focus Visible) a WCAG 2.4.11 (Focus Appearance – Level AA).
- **Konkrétní návrh opravy:**  
  Zavést výrazný dvoubarevný fokusový kroužek pomocí `focus-visible:ring-2`.

```css
/* src/app/globals.css */
button:focus-visible,
a:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
[role="button"]:focus-visible {
  outline: 2px solid #3b82f6 !important;
  outline-offset: 2px !important;
  box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.25) !important;
}
```

---

## Souhrnná statistika nálezů

| Závažnost | Počet nálezů | Klíčové oblasti dopadu |
|---|:---:|---|
| **CRITICAL** | **4** | Blokace orientace displeje, Destrukce layoutu bezely (46px volného místa), Chybějící mobilní menu, Zákaz zoomu ve Viewportu, Nevyhovující kontrast `--text-faint` |
| **HIGH** | **10** | Fixní html/body rozbíjející klávesnici, ořez tabulky bez scrollu, neoptimalizované `<img>` (80MB zátěž), nečitelné odznaky ve světlém režimu, chybějící formulářové labely, chybějící focus trap a TDZ v Lightboxu |
| **MEDIUM** | **6** | Mikro-fonty pod 9px, ARIA stavy přepínačů a záložek, nativní `confirm/prompt`, duplicitní PWA meta tagy, chybějící double-tap, slabé focus indikátory |
| **LOW** | **1** | Mrtvý kód v klientském bundlu (`ThemeToggle.tsx`) |
| **CELKEM** | **21** | **Kompletně zmapovaný a analyzovaný frontend** |

---

### Doporučené pořadí realizace náprav (Action Plan)
1. **Fáze 1 (Okamžitá odblokace mobilních zařízení):**
   - Odstranit agresivní overlay v `OrientationGuard.tsx`.
   - Zrušit fixní 3.25rem bezely v `DashboardShell.tsx`.
   - Propojit `MobileNavContext.tsx` a zapojit responzivní Drawer pro `Sidebar.tsx`.
   - Upravit `layout.tsx` (povolit škálování viewportu).
2. **Fáze 2 (Přístupnost a typografie - WCAG AA):**
   - Upravit `--text-faint` v `globals.css` na vyhovující kontrastní poměr $> 4.5:1$.
   - Opravit barevné varianty komponenty `Badge.tsx` pro světlý režim.
   - Doplnit `id` a `htmlFor` do všech formulářů (`orders/new`, `orders/[id]`).
   - Převést `div onClick` v `PhotoGallery.tsx` na sémantické `<button>`.
3. **Fáze 3 (Výkon a stabilita kódu):**
   - Nahradit `<img>` za `next/image` v galerijní mřížce.
   - Odstranit synchronní `setState` v `useEffect` napříč komponentami.
   - Opravit TDZ pochybení u handlerů v `PhotoGallery.tsx`.
4. **Fáze 4 (Luxusní mobilní interakce a Lightbox):**
   - Doplnit clamping a multiplikativní pinch-to-zoom do fotogalerie.
   - Reorganizovat HUD lišty Lightboxu na mobilních zařízeních.
   - Přidat podporu pro double-tap a focus trap.
