# Technický Audit: Backend, API & Bezpečnost (Aurivon Atelier)
**Datum auditu:** 20. října 2026  
**Auditor:** Backend, API & Security Auditor Subagent  
**Cílový repozitář:** `C:\Aurivon\Aurivon Hub`  
**Rozsah auditu:** 30 REST API endpointů v `src/app/api/`, servisní a integrační vrstva v `src/lib/`, databázová vrstva Prisma ORM & SQLite, proměnné prostředí a autentizace.

---

## 1. Souhrnná Bezpečnostní a Výkonnostní Statistika

| Metrika | Naměřená hodnota | Hodnocení stavu |
|---|---|---|
| **Celkem auditovaných API endpointů** | 30 | Kompletní pokrytí |
| **Kritické zranitelnosti (CRITICAL)** | 3 | **AKUTNÍ RIZIKO (RCE, Arbitrary File Read, Absence Auth)** |
| **Závažné zranitelnosti (HIGH)** | 5 | Vysoké riziko (XSS, DoS, TOCTOU Race Condition, Data Leak) |
| **Střední zranitelnosti (MEDIUM)** | 6 | Architektonické & Integritní vady (N+1, SQLite FK, Schema drift) |
| **Nízké zranitelnosti (LOW)** | 4 | Robustnost, timeouty, HTTP 500 místo 400 |
| **Pokrytí API autentizací / autorizací** | **0 % (0/30 endpointů)** | **Zcela nechráněno** |
| **Využití Zod validace na vstupech (POST/PUT)** | **18 % (4/22 mutačních tras)** | Silně nedostatečné |
| **Transakční integrita atomických operací** | Částečná (chybí uzamčení u skladu) | Riziko nekonzistence stavu |

---

## 2. Přehled Všech 30 API Endpointů a Jejich Status

| # | Endpoint | Metoda | Autentizace | Validace vstupu | Status auditu |
|---|---|---|---|---|---|
| 1 | `/api/orders` | `GET` | ❌ Žádná | ❌ Bez stránkování | ⚠️ MEDIUM (Memory leak / PII leak) |
| 2 | `/api/orders` | `POST` | ❌ Žádná | ❌ Bez Zod schématu | ⚠️ HIGH (Nevalidované vstupy, chybí trackingToken) |
| 3 | `/api/orders/[id]` | `GET` | ❌ Žádná | ⚠️ Jen parseInt | ⚠️ MEDIUM (Neomezený přístup k detailu) |
| 4 | `/api/orders/[id]` | `PUT` | ❌ Žádná | ⚠️ Zod passthrough | ⚠️ HIGH (Schema drift crash, soubory na disk) |
| 5 | `/api/orders/[id]` | `DELETE` | ❌ Žádná | ⚠️ Jen parseInt | ⚠️ HIGH (Neautorizované smazání zakázky) |
| 6 | `/api/orders/[id]/ai-listing` | `POST` | ❌ Žádná | ✅ Zod (GenerateSchema) | ⚠️ MEDIUM (DoS riziko blokováním GPU 120s) |
| 7 | `/api/orders/[id]/export-fakta` | `GET` | ❌ Žádná | ❌ Chybí isNaN(id) | ⚠️ LOW (HTTP Header Injection v filename) |
| 8 | `/api/orders/[id]/photos` | `GET` | ❌ Žádná | ⚠️ Jen parseInt | OK (Základní čtení) |
| 9 | `/api/orders/[id]/photos` | `POST` | ❌ Žádná | ❌ Bez kontroly MIME/size | ⚠️ HIGH (Neomezený upload souborů do RAM/disku) |
| 10 | `/api/orders/[id]/photos` | `PUT` | ❌ Žádná | ❌ Bez validace pole | ⚠️ MEDIUM (N+1 sekvenční zápisy, cizí fotky) |
| 11 | `/api/orders/[id]/photos` | `DELETE` | ❌ Žádná | ⚠️ Jen searchParams | ⚠️ HIGH (Chybí vazba photoId na orderId) |
| 12 | `/api/orders/[id]/protocol` | `GET` | ❌ Žádná | ❌ Chybí isNaN(id) | 🔴 **HIGH (Stored XSS v HTML generátoru)** |
| 13 | `/api/track/[token]` | `GET` | 🌐 Veřejné | ⚠️ Token string | ⚠️ MEDIUM (Chybí rate limit, únik interního ID) |
| 14 | `/api/parts` | `GET` | ❌ Žádná | ➖ Bez parametrů | OK |
| 15 | `/api/parts` | `POST` | ❌ Žádná | ❌ Ruční bez Zod | ⚠️ MEDIUM (Nevyužívá hotové PartSchema) |
| 16 | `/api/parts/[id]` | `PUT` | ❌ Žádná | ❌ Chybí isNaN, bez Zod | ⚠️ HIGH (Záporný sklad, chybí 404) |
| 17 | `/api/parts/[id]` | `DELETE` | ❌ Žádná | ❌ Chybí isNaN | ⚠️ MEDIUM (500 při neexistenci, cizí klíče) |
| 18 | `/api/inventory/assign` | `POST` | ❌ Žádná | ❌ Ruční validace | 🔴 **HIGH (TOCTOU Race Condition, chybí check zakázky)** |
| 19 | `/api/drop/upload` | `POST` | ❌ Žádná | ❌ Bez MIME/velikosti | 🔴 **HIGH (Arbitrary Upload, DoS, znečištění zakázky #1)** |
| 20 | `/api/media/events` | `GET` | ❌ Žádná | ➖ SSE Stream | ⚠️ MEDIUM (Memory leak listenerů, nechráněný stream) |
| 21 | `/api/media/rehook` | `POST` | ❌ Žádná | ⚠️ Typová kontrola | ⚠️ LOW (Hardcoded C:\ cesty) |
| 22 | `/api/media/render` | `POST` | ❌ Žádná | ❌ Bez sanitizace | 🔴 **CRITICAL (Command Injection / RCE v cmd.exe)** |
| 23 | `/api/media/video` | `GET` | ❌ Žádná | ❌ Neomezený `?path=` | 🔴 **CRITICAL (Arbitrary File Read / Path Traversal)** |
| 24 | `/api/social/assets` | `GET/POST/PATCH/DELETE` | ❌ Žádná | ❌ Bez Zod validace | ⚠️ MEDIUM (Bez stránkování, 500 chyby) |
| 25 | `/api/social/kill-switch` | `POST` | ❌ Žádná | ⚠️ Jen typy | ⚠️ HIGH (Neoprávněné vypnutí publikace v celém Hubu) |
| 26 | `/api/social/publish` | `POST` | ❌ Žádná | ⚠️ Jen typy | ⚠️ MEDIUM (Mrtvé importy child_process, mock publikace) |
| 27 | `/api/social/refine` | `POST` | ❌ Žádná | ⚠️ Bez isNaN | ⚠️ LOW (Pád na 500 při neexistenci assetId) |
| 28 | `/api/market` | `GET/POST` | ❌ Žádná | ❌ Bez deduplikace | ⚠️ MEDIUM (Nekonečný růst DB duplikáty, nevalidovaný float) |
| 29 | `/api/market/alerts` | `GET/POST` | ❌ Žádná | ❌ Bez Zod validace | ⚠️ LOW |
| 30 | `/api/stats` | `GET` | ❌ Žádná | ➖ Výpočet v RAM | ⚠️ HIGH (Únik finančních dat + Neefektivní JS N+1 RAM) |
| 31 | `/api/agent/status` | `GET` | ❌ Žádná | ➖ Externí healthcheck | OK (Timeout 2s implementován) |
| 32 | `/api/agent/timegrapher` | `GET/PUT` | ❌ Žádná | ❌ Nevalidovaný JSON | ⚠️ HIGH (JSON.parse crash v GETu, neautorizovaný přepis) |
| 33 | `/api/ai/analyze-watch` | `POST` | ❌ Žádná | ⚠️ Ošetřen fallback | ⚠️ MEDIUM (DoS paměti velkými Base64 stringy) |
| 34 | `/api/cms` | `GET/PUT` | ❌ Žádná | ❌ Bez sanitizace | ⚠️ HIGH (Neautorizovaný přepis veřejného webu) |
| 35 | `/api/customers` | `GET/POST` | ❌ Žádná | ❌ Bez Zod | 🔴 **HIGH (GDPR masivní únik PII dat zákazníků)** |
| 36 | `/api/eshop/sync` | `POST` | ❌ Žádná | ➖ Trigger | ⚠️ MEDIUM (Vadná podmínka `if (success)` vrací false positive) |
| 37 | `/api/system/recovery` | `GET/POST` | ❌ Žádná | ➖ Trigger | ⚠️ MEDIUM (Neautorizovaný restart úloh) |
| 38 | `/api/system/token-refresh` | `GET/POST` | ❌ Žádná | ➖ Trigger | ⚠️ LOW (Chybí timeout na Graph API) |

---

## 3. Detailní Seznam Nalezených Zranitelností a Chyb

### SEC-01: Remote Code Execution (OS Command Injection) v Media Renderu
- **Soubor a řádek:** `src/app/api/media/render/route.ts:36-42`
- **Závažnost:** `CRITICAL` (CVSS 9.8)
- **Kategorie OWASP:** A03:2021 – Injection
- **Popis zranitelnosti:**  
  Endpoint sestavuje řetězec systémového příkazu pro spuštění Python skriptu pomocí neescapované řetězcové interpolace parametrů `hookIndex` a `caseMaterial` (pocházejícího ze `zakazka.material_pouzdra`):
  ```typescript
  const cmd = `python "${cutterScript}" --order-id ${orderId} --slug "${slug}" --hook-index ${hookIndex} --case-material "${caseMaterial}"`;
  const { stdout, stderr } = await execAsync(cmd, { cwd: 'C:\\Aurivon\\pipeline', ... });
  ```
  V systému Windows funkce `exec` předává příkaz do `cmd.exe /d /s /c "..."`. Pokud uživatel vytvoří zakázku s materiálem pouzdra např. `Ocel" & calc.exe & "` nebo pošle `hookIndex: "0 & whoami"`, dojde k okamžitému vykonání libovolného kódu s oprávněním běžícího procesu Node.js!
- **Dopad:** Úplné převzetí serveru útočníkem, kompromitace celého PC v ateliéru.
- **Kód opravy:**  
  Nahradit zranitelný `exec` voláním `execFile` bez použití systémového shellu s předáním argumentů v poli, a přísně validovat `hookIndex` jako celé číslo.
  ```typescript
  import { execFile } from 'child_process';
  import { promisify } from 'util';
  const execFileAsync = promisify(execFile);

  // Přísná validace argumentů
  const safeHookIndex = Math.max(0, Math.min(4, parseInt(String(hookIndex), 10) || 0));
  const safeCaseMaterial = String(caseMaterial).replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();

  const cutterScript = path.resolve('C:\\Aurivon\\pipeline\\video_cutter.py');
  const args = [
    cutterScript,
    '--order-id', String(orderId),
    '--slug', slug,
    '--hook-index', String(safeHookIndex),
    '--case-material', safeCaseMaterial
  ];

  const { stdout, stderr } = await execFileAsync('python', args, {
    cwd: 'C:\\Aurivon\\pipeline',
    timeout: 120000,
    encoding: 'utf-8',
    shell: false // Zákaz spouštění přes cmd.exe
  });
  ```

---

### SEC-02: Arbitrary File Read / Path Traversal ve Video Streamingu
- **Soubor a řádek:** `src/app/api/media/video/route.ts:13-26`
- **Závažnost:** `CRITICAL` (CVSS 9.1)
- **Kategorie OWASP:** A01:2021 – Broken Access Control
- **Popis zranitelnosti:**  
  Endpoint přijímá query parametr `?path=` a bez jakékoliv validace nebo omezení do povoleného adresáře soubor přímo otevře a odešle klientovi:
  ```typescript
  const directPath = searchParams.get('path');
  if (directPath && fs.existsSync(directPath)) {
    filePath = directPath;
  }
  ```
  Kterýkoliv externí uživatel může zavolat `GET /api/media/video?path=C:\Aurivon\Aurivon Hub\.env.local` nebo `?path=C:\Windows\win.ini` a stáhnout soukromé klíče, hesla, zdrojové kódy či celou SQLite databázi `dev.db`.
- **Dopad:** Okamžitý únik veškerých secrets, produkčních eBay klíčů, databáze a citlivých dat.
- **Kód opravy:**  
  Zcela odstranit parametr `directPath` nebo vynutit striktní kontrolu, že cesta leží výhradně uvnitř povoleného adresáře `C:\Aurivon\Workspace`.
  ```typescript
  const ALLOWED_ROOT = path.resolve('C:\\Aurivon\\Workspace');

  if (assetId) {
    const asset = await prisma.marketingAsset.findUnique({
      where: { id: Number(assetId) }
    });
    if (asset?.video_cesta) {
      const resolved = path.resolve(asset.video_cesta);
      if (resolved.startsWith(ALLOWED_ROOT) && fs.existsSync(resolved)) {
        filePath = resolved;
      }
    }
  }

  // Přímý parametr 'path' POUZE pokud je explicitně validován vůči ALLOWED_ROOT:
  if (!filePath && directPath) {
    const resolved = path.resolve(directPath);
    if (!resolved.startsWith(ALLOWED_ROOT)) {
      return NextResponse.json({ error: 'Přístup odepřen: Cesta mimo povolený workspace' }, { status: 403 });
    }
    if (fs.existsSync(resolved)) {
      filePath = resolved;
    }
  }
  ```

---

### SEC-03: Úplná Absence Autentizace a Autorizace (Falešný Login)
- **Soubor a řádek:** `src/app/page.tsx:13-30`, `src/middleware.ts` (neexistuje), všechny routy v `src/app/api/`
- **Závažnost:** `CRITICAL` (CVSS 9.8)
- **Kategorie OWASP:** A07:2021 – Identification and Authentication Failures
- **Popis zranitelnosti:**  
  Vstupní stránka `src/app/page.tsx` má pouze vizuální formulář:
  ```tsx
  <Link href="/dashboard" className="...">Vstoupit do Hubu</Link>
  ```
  Heslo se nikam neodesílá, neověřuje se proti databázi (`Uzivatel.heslo_hash`), nevytváří se žádná session, cookie ani JWT token. Soubor `middleware.ts` v projektu vůbec neexistuje. Všech 30 backendových endpointů je otevřeno komukoliv v síti (včetně Tailscale / LAN).
- **Dopad:** Kdokoliv v dosahu sítě může bez přihlášení mazat zakázky, stahovat kompletní seznam zákazníků s telefonními čísly a měnit obsah webu.
- **Kód opravy:**  
  1. Zavedení `src/middleware.ts` s kontrolou ateliérového session cookie nebo tokenu.
  2. Implementace API klíče / Bearer tokenu pro lokální agenty (Python bridge na portu 8301).
  ```typescript
  // src/middleware.ts
  import { NextResponse } from 'next/server';
  import type { NextRequest } from 'next/request';

  export function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // Veřejné výjimky: sledovací klientský portál a statika
    if (
      pathname.startsWith('/track') ||
      pathname.startsWith('/api/track') ||
      pathname.startsWith('/_next') ||
      pathname === '/' ||
      pathname === '/api/login' ||
      pathname === '/favicon.ico'
    ) {
      return NextResponse.next();
    }

    // Kontrola interního API tokenu pro PC Agenta
    const agentToken = request.headers.get('x-aurivon-agent-token');
    if (pathname.startsWith('/api/agent') && agentToken === process.env.AGENT_SECRET_KEY) {
      return NextResponse.next();
    }

    // Kontrola session cookie pro ateliér
    const sessionToken = request.cookies.get('aurivon_session')?.value;
    if (!sessionToken || sessionToken !== process.env.ATELIER_SESSION_SECRET) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Neautorizovaný přístup. Vyžadováno přihlášení.' }, { status: 401 });
      }
      return NextResponse.redirect(new URL('/', request.url));
    }

    return NextResponse.next();
  }

  export const config = {
    matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
  };
  ```

---

### SEC-04: Stored Cross-Site Scripting (XSS) v Generátoru Servisního Protokolu
- **Soubor a řádek:** `src/app/api/orders/[id]/protocol/route.ts:144, 148, 158, 166`
- **Závažnost:** `HIGH` (CVSS 8.2)
- **Kategorie OWASP:** A03:2021 – Injection (Cross-Site Scripting)
- **Popis zranitelnosti:**  
  Endpoint generuje dynamický HTML dokument a vrací jej s hlavičkou `Content-Type: text/html`:
  ```typescript
  const html = `... <h1 class="serif text-[29px]">${title}</h1>
  <div class="serif">${reference}</div>
  <div class="metric-num">${serial}</div> ...`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html' } });
  ```
  Hodnoty `znacka`, `model`, `kalibr`, `serial_number` jsou vloženy bez jakéhokoliv HTML escapování. Pokud útočník nebo zákazník vloží např. model `<script>fetch('/api/customers').then(...)</script>`, skript se spustí v prohlížeči hodináře při otevření protokolu.
- **Dopad:** Krádež relace, spuštění akcí pod identitou hodináře, zfalšování servisního protokolu.
- **Kód opravy:**  
  Vytvořit pomocnou sanitizační funkci a escapovat veškeré vstupní řetězce:
  ```typescript
  function escapeHtml(unsafe: string | null | undefined): string {
    if (!unsafe) return 'N/A';
    return String(unsafe)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  const title = escapeHtml(`${order.znacka || ''} ${order.model || ''}`.trim());
  const reference = escapeHtml(order.model);
  const serial = escapeHtml(order.serial_number);
  const caliber = escapeHtml(order.kalibr);
  ```

---

### SEC-05: Neomezený Upload Souborů & DoS Vyčerpáním Paměti (RAM & Disk)
- **Soubor a řádek:** `src/app/api/drop/upload/route.ts:16, 42-43, 80`, `src/app/api/orders/[id]/photos/route.ts:55-56`
- **Závažnost:** `HIGH` (CVSS 7.5)
- **Kategorie OWASP:** A04:2021 – Insecure Design / Denial of Service
- **Popis zranitelnosti:**  
  1. **Vyčerpání RAM (OOM Crash):** Soubory jsou načítány celé do V8 haldy pomocí `await file.arrayBuffer()` bez jakéhokoliv limitu velikosti. Nahrání 4K videa (1–4 GB z iPhonu) způsobí okamžitý pád procesu Node.js (`JavaScript heap out of memory`).
  2. **Chybějící kontrola MIME typů:** Kontroluje se pouze přípona souboru `path.extname(file.name)`. Útočník může nahrát libovolný binární soubor přejmenovaný na `.mp4` nebo `.jpg`.
  3. **Znečištění zakázky #1:** Pokud v `/api/drop/upload` není zadáno `orderId`, kód provede fallback `targetOrderId = 1`, čímž cizí fotky bez varování přiřadí zakázce #1.
- **Dopad:** Pád celého Next.js serveru, vyčerpání kapacity SSD disku, narušení databáze zakázek.
- **Kód opravy:**  
  Implementovat přísný limit velikosti souborů (např. 25 MB pro fotky, 500 MB pro video se streamovaným zápisem na disk), validovat skutečný MIME type z hlavičky a odmítnout upload bez platného `orderId`.
  ```typescript
  const MAX_PHOTO_SIZE = 25 * 1024 * 1024; // 25 MB
  const ALLOWED_PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

  if (!order) {
    return NextResponse.json({ error: 'Neplatná nebo neexistující zakázka. Upload zamítnut.' }, { status: 400 });
  }

  for (const file of files) {
    if (file.size > MAX_PHOTO_SIZE) {
      return NextResponse.json({ error: `Soubor ${file.name} překračuje limit 25 MB` }, { status: 413 });
    }
    if (!ALLOWED_PHOTO_MIMES.includes(file.type)) {
      return NextResponse.json({ error: `Nepovolený typ souboru: ${file.type}` }, { status: 415 });
    }
  }
  ```

---

### SEC-06: Masivní Únik Osobních Údajů (GDPR PII) a Finančních Metrik
- **Soubor a řádek:** `src/app/api/customers/route.ts:6-16`, `src/app/api/stats/route.ts:4-99`
- **Závažnost:** `HIGH` (CVSS 7.5)
- **Kategorie OWASP:** A01:2021 – Broken Access Control / Sensitive Data Exposure
- **Popis zranitelnosti:**  
  1. Endpoint `/api/customers` vrací kompletní databázi zákazníků: jména, telefonní čísla, e-maily i Instagram účty bez ověření oprávnění.
  2. Endpoint `/api/stats` bez autentizace publikuje celkový obrat, čistý měsíční zisk, marže a hodnotu skladu.
  3. Veřejný tracking portál `/track/[token]` sice filtruje citlivé ceny, ale vrací `protocolUrl: /api/orders/${order.id}/protocol` a `orderId: order.id`. Přímým voláním `/api/orders/[id]` nebo `/api/orders` lze následně vytěžit kompletní servisní a finanční historii zakázky.
- **Dopad:** Porušení GDPR (hrozba pokut), únik obchodního tajemství a zákaznického portfolia konkurenci.
- **Kód opravy:**  
  Uzamknout endpointy `/api/customers` a `/api/stats` za autentizační bariéru. V `/api/track/[token]` nahradit `orderId` anonymním UUID a přístup k protokolu chránit tokenem:
  ```typescript
  // Bezpečný odkaz na protokol vázaný na tracking token, nikoliv na číselné ID zakázky:
  protocolUrl: `/api/track/${token}/protocol`
  ```

---

### SEC-07: Concurrency TOCTOU Race Condition v Inventáři (Odečítání Dílů)
- **Soubor a řádek:** `src/app/api/inventory/assign/route.ts:24-47`
- **Závažnost:** `HIGH` (CVSS 7.4)
- **Kategorie OWASP:** A04:2021 – Insecure Design / Race Conditions
- **Popis zranitelnosti:**  
  Při přiřazování dílu do zakázky probíhá kontrola zůstatku skladu mimo transakci:
  ```typescript
  const part = await prisma.dil.findUnique({ where: { id: pId } });
  if (part.skladem < qty) return NextResponse.json({ error: 'Není dostatek kusů' }, { status: 400 });

  await prisma.$transaction([
    prisma.zakazkaDil.create({ ... }),
    prisma.dil.update({
      where: { id: pId },
      data: { skladem: part.skladem - qty } // TOCTOU CHYBA!
    })
  ]);
  ```
  Pokud dva technici nebo dva paralelní požadavky přiřadí stejný díl ve stejný okamžik (např. zbývá 1 kus, oba žádají 1 kus):
  1. Oba přečtou `part.skladem = 1`.
  2. Oba projdou podmínkou `1 < 1` (false).
  3. Oba zapíší `skladem: 1 - 1 = 0`.  
  Výsledkem je, že byly vydány 2 kusy, ačkoliv byl na skladě pouze 1, a stav skladu je nekonzistentní. Navíc kód **vůbec nekontroluje existenci zakázky `oId`**, což v SQLite (kde jsou cizí klíče standardně vypnuté) vytvoří osiřelý záznam v `ZakazkaDil`!
- **Dopad:** Chyby v inventuře, záporný sklad, chybějící díly při reálné opravě.
- **Kód opravy:**  
  Použít interaktivní transakci s atomickým `decrement` a ověřením existence zakázky:
  ```typescript
  const result = await prisma.$transaction(async (tx) => {
    // 1. Ověření zakázky
    const orderExists = await tx.zakazka.findUnique({ where: { id: oId } });
    if (!orderExists) {
      throw new Error('ORDER_NOT_FOUND');
    }

    // 2. Atomický update skladu s podmínkou dostatečného počtu
    const updatedPart = await tx.dil.update({
      where: { 
        id: pId,
        skladem: { gte: qty } // Zabrání přepsání do mínusu na úrovni DB
      },
      data: {
        skladem: { decrement: qty }
      }
    });

    // 3. Vytvoření vazby
    const assignment = await tx.zakazkaDil.create({
      data: {
        zakazka_id: oId,
        dil_id: pId,
        mnozstvi: qty,
        cena_kus_zapoctena: updatedPart.nakupni_cena || 0
      }
    });

    return assignment;
  }).catch((err) => {
    if (err.message === 'ORDER_NOT_FOUND') return { error: 'Zakázka nenalezena', status: 404 };
    return { error: 'Nedostatek kusů na skladě nebo díl nenalezen', status: 400 };
  });
  ```

---

### SEC-08: Produkční eBay API Klíče v `.env.local` & Neignorovaná Databáze v Gitu
- **Soubor a řádek:** `.env.local:10-12`, `.gitignore:43-44`
- **Závažnost:** `HIGH` (CVSS 7.1)
- **Kategorie OWASP:** A05:2021 – Security Misconfiguration
- **Popis zranitelnosti:**  
  1. V `.env.local` jsou uloženy živé produkční API klíče pro eBay Developer Program:
     ```env
     EBAY_APP_ID="JiriPodo-WatchRad-PRD-(odstraneno)"
     EBAY_DEV_ID="44939e70-1151-4f1c-bdf7-0d8dd504e12d"
     EBAY_CERT_ID="PRD-(odstraneno)"
     ```
  2. V `.gitignore` je uvedeno `*.db-wal` a `*.db-shm`, ale samotný soubor hlavní databáze `prisma/dev.db` (nebo `*.db`) **zde chybí**.
- **Dopad:** Při neopatrném `git add .` hrozí commit produkční databáze s historií zakázek a zákazníků do GitHub repozitáře.
- **Kód opravy:**  
  Doplnit `.gitignore`:
  ```gitignore
  # SQLite databases
  *.db
  *.sqlite
  *.sqlite3
  prisma/*.db
  prisma/*.db-journal
  ```

---

### SEC-09: Schema Drift & Běhové Pády Prisma ORM při Aktualizaci Zakázky
- **Soubor a řádek:** `src/lib/zodSchemas.ts:22-24`, `src/app/api/orders/[id]/route.ts:69-72, 112-115`
- **Závažnost:** `MEDIUM` (CVSS 6.5)
- **Kategorie OWASP:** A04:2021 – Insecure Design / Data Integrity
- **Popis zranitelnosti:**  
  V `zodSchemas.ts` jsou definována pole:
  `prijato_datum`, `dokonceno_datum`, `predano_datum`, `zaloha`.  
  V Prisma modelu `Zakazka` (`prisma/schema.prisma`) se však tato pole jmenují `prijato_kdy` a `dokonceno_kdy`, zatímco `predano_datum` a `zaloha` v modelu **vůbec neexistují**!  
  Protože `OrderUpdateSchema` obsahuje `.passthrough()`, pokud frontend pošle `predano_datum`, kód jej převede na `Date` a předá přímo do `prisma.zakazka.update({ where: { id }, data })`. Prisma okamžitě vyhodí výjimku:
  `Unknown argument 'predano_datum' for type ZakazkaUpdateInput`. Požadavek zhavaruje s HTTP 500 a změny se neuloží.
- **Dopad:** Nemožnost uložit stav hodinek, pád ateliérového UI při odeslání formuláře.
- **Kód opravy:**  
  Sjednotit `zodSchemas.ts` s Prisma modelem a explicitně mapovat pole před předáním do ORM:
  ```typescript
  // src/lib/zodSchemas.ts
  export const OrderUpdateSchema = z.object({
    znacka: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
    stav: z.string().optional(),
    prijato_kdy: z.string().or(z.date()).optional(),
    deadline: z.string().or(z.date()).nullable().optional(),
    dokonceno_kdy: z.string().or(z.date()).nullable().optional(),
    cena_odhad: z.number().nullable().optional(),
    cena_prace: z.number().nullable().optional(),
    naklady_ostatni: z.number().nullable().optional(),
    kalibr: z.string().nullable().optional(),
    material_pouzdra: z.string().nullable().optional(),
    // ...
  }).strict(); // Žádný passthrough neznámých polí!
  ```

---

### SEC-10: Tracking Token se Nikdy Negeneruje (Nefunkční Klientský Portál)
- **Soubor a řádek:** `src/app/api/orders/route.ts:52-103`
- **Závažnost:** `MEDIUM` (CVSS 5.3)
- **Kategorie OWASP:** A04:2021 – Functional Bug / Insecure Design
- **Popis zranitelnosti:**  
  Model `Zakazka` má unikátní sloupec `trackingToken String? @unique`.  
  Při vytvoření zakázky v `POST /api/orders` se však parametr `trackingToken` vůbec nenastavuje a zůstává `null`. Zákazník tak nikdy neobdrží funkční kód pro sledování hodinek `/track/[token]` a generování odkazu na WhatsApp selhává.
- **Kód opravy:**  
  Generovat bezpečný kryptografický token při vytvoření zakázky:
  ```typescript
  import crypto from 'crypto';

  const trackingToken = crypto.randomBytes(6).toString('hex'); // 12-místný hex kód (např. 7f3a9b1c2d4e)

  const order = await prisma.zakazka.create({
    data: {
      ...orderData,
      trackingToken,
    }
  });
  ```

---

### SEC-11: Vadná Podmínka v E-Shop Sync Route (Falešný Úspěch)
- **Soubor a řádek:** `src/app/api/eshop/sync/route.ts:4-11`
- **Závažnost:** `MEDIUM` (CVSS 5.0)
- **Popis zranitelnosti:**  
  Funkce `syncToWeb()` v `src/lib/eshopSync.ts` vrací objekt:
  `{ success: true, count: ... }` při úspěchu a `{ success: false, error: ... }` při selhání.  
  V route handleru je však napsáno:
  ```typescript
  export async function POST() {
    const success = await syncToWeb();
    if (success) { // V Javascriptu je objekt { success: false } VŽDY TRUTHY!
      return NextResponse.json({ success: true });
    } else {
      return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
    }
  }
  ```
  Větev `else` se nikdy nespustí! I když synchronizace selže (např. kvůli zápisu na neexistující disk), API vrátí `{ success: true }`, což vyvolá falešný pocit synchronizovaného e-shopu.
- **Kód opravy:**  
  ```typescript
  export async function POST() {
    const res = await syncToWeb();
    if (res.success) {
      return NextResponse.json({ success: true, count: res.count, targets: res.targets });
    }
    return NextResponse.json({ error: res.error || 'Sync failed' }, { status: 500 });
  }
  ```

---

### SEC-12: Databázové N+1 Sekvenční Smyčky & Neefektivní JS Agregace
- **Soubor a řádek:** `src/app/api/orders/[id]/photos/route.ts:100-108`, `src/app/api/stats/route.ts:16-84`
- **Závažnost:** `MEDIUM` (CVSS 5.3)
- **Kategorie:** Výkon & Databázová Integrita
- **Popis zranitelnosti:**  
  1. **N+1 Update fotek:**
     ```typescript
     for (const item of body.photos) {
       await prisma.fotka.update({ where: { id: item.id }, data: { ... } });
     }
     ```
     Při přeřazení 20 fotografií se posílá 20 samostatných dotazů do SQLite bez transakce.
  2. **Výpočty statistik v RAM místo v SQL:**
     `/api/stats` načte celou tabulku zakázek i dílů (`findMany({ include: { dily: { include: { dil: true } } } })`) a provádí filtrování a součty v cyklu v JavaScriptu. Při stovkách zakázek to způsobí vysokou latenci a zbytečné vytížení procesoru.
- **Kód opravy:**  
  1. Spojit aktualizaci fotek do jediné transakce:
     ```typescript
     await prisma.$transaction(
       body.photos.map((item: any) =>
         prisma.fotka.update({
           where: { id: item.id },
           data: { orderIndex: item.orderIndex, typ: item.typ }
         })
       )
     );
     ```
  2. Využít Prisma agregace `prisma.dil.aggregate({ _sum: { ... } })` a filtrování přímo v SQLite.

---

### SEC-13: Chybějící Kontrola SQLite Cizích Klíčů (Foreign Keys) a Checkpointing
- **Soubor a řádek:** `src/lib/prisma.ts:9-14`
- **Závažnost:** `MEDIUM` (CVSS 5.5)
- **Kategorie:** Databázová Integrita
- **Popis zranitelnosti:**  
  SQLite má cizí klíče standardně **vypnuté**! V `prisma.ts` se nastavuje:
  ```typescript
  prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA busy_timeout = 10000;').catch(() => {});
  ```
  `PRAGMA foreign_keys = ON;` **zde zcela chybí**! Pokud je v SQLite smazán zákazník nebo díl, nedochází k vynucení referenční integrity a v tabulkách zůstávají neplatné reference.  
  Dále chybí řízený checkpointing (`PRAGMA wal_checkpoint(TRUNCATE)`), což při vysokém počtu zápisů vede k nekontrolovanému růstu souboru `dev.db-wal`.
- **Kód opravy:**  
  ```typescript
  // src/lib/prisma.ts
  if (typeof window === 'undefined') {
    prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON;').catch(console.error);
    prisma.$executeRawUnsafe('PRAGMA journal_mode = WAL;').catch(console.error);
    prisma.$executeRawUnsafe('PRAGMA synchronous = NORMAL;').catch(console.error);
    prisma.$executeRawUnsafe('PRAGMA busy_timeout = 10000;').catch(console.error);
  }
  ```

---

### SEC-14: Únik Paměti u SSE Event Listenerů (Memory Leak)
- **Soubor a řádek:** `src/app/api/media/events/route.ts:46-65`
- **Závažnost:** `MEDIUM` (CVSS 5.3)
- **Popis zranitelnosti:**  
  Pokud klient ukončí SSE spojení neočekávaně (např. zavřením tabu v mobilním prohlížeči, výpadkem Wi-Fi bez `request.signal.abort`), interval `heartbeatInterval` sice detekuje chybu a zavolá `clearInterval`, ale odhlášení listenerů:
  `orderEventEmitter.off('order_event', handleOrderEvent)` se neprovede, protože je vázáno výhradně na událost `abort`. Při každém takovém odpojení zůstává v paměti viset instance controlleru a streamu.
- **Kód opravy:**  
  Zabalit úklid do společné funkce volané jak z `abort`, tak z výjimky v heartbeatu:
  ```typescript
  let isCleanedUp = false;
  const cleanup = () => {
    if (isCleanedUp) return;
    isCleanedUp = true;
    clearInterval(heartbeatInterval);
    orderEventEmitter.off('order_event', handleOrderEvent);
    orderEventEmitter.off('state_transition', handleStateTransition);
    orderEventEmitter.off('render_progress', handleRenderProgress);
    try { controller.close(); } catch {}
  };

  request.signal.addEventListener('abort', cleanup);

  const heartbeatInterval = setInterval(() => {
    try {
      controller.enqueue(encoder.encode(`: ping\n\n`));
    } catch {
      cleanup();
    }
  }, 20000);
  ```

---

### SEC-15: Chybějící Zpracování JSON SyntaxError v API Route Handlerech
- **Soubor a řádek:** Všech 22 mutačních endpointů (např. `src/app/api/parts/route.ts:17`, `src/app/api/orders/[id]/route.ts:40`)
- **Závažnost:** `LOW` (CVSS 3.7)
- **Popis zranitelnosti:**  
  Pokud klient odešle prázdné tělo nebo nevalidní JSON (`{`), volání `await request.json()` vyvolá nativní `SyntaxError`. Protože toto volání není obaleno ve specifickém bloku, spadne do obecného `catch` a vrátí:
  `{ error: "Failed to..." }, status: 500`.  
  Klient tak dostává klamnou informaci, že selhal server (Internal Server Error), ačkoliv šlo o chybu klienta (Bad Request 400).
- **Kód opravy:**  
  Vytvořit bezpečnou utilitu pro parsování requestu:
  ```typescript
  export async function parseJsonBody<T = any>(request: Request): Promise<{ data: T | null; error: NextResponse | null }> {
    try {
      const data = await request.json();
      return { data, error: null };
    } catch {
      return { 
        data: null, 
        error: NextResponse.json({ error: 'Neplatný JSON formát v těle požadavku' }, { status: 400 }) 
      };
    }
  }
  ```

---

## 4. Analýza Integrací a Externích Služeb

### 4.1. Lokální LLM Engine (Ollama - `src/lib/llm.ts`)
- **Timeouty a pády:** Timeout je nastaven na 90s resp. 120s (`timeoutMs: 120000`). Pokud Ollama běží, ale model není nahraný v VRAM, požadavek blokuje worker thread Next.js po celé 2 minuty.
- **Fail-safe mechanismus:** Velmi dobře implementován záložní tvořič šablon (`High-grade template fallback`) pro Instagram, eBay i Chrono24. Pokud Ollama spadne, uživatel stále obdrží kvalitní text.
- **Doporučení:** Snížit timeout na 30–45s a implementovat jednoduchý in-memory cache pro vygenerované texty.

### 4.2. Windows PC Agent Bridge (Port 8301 & Timegrapher)
- **Timeouty:** `/api/agent/status` má implementován 2000ms timeout s `AbortController`, což je vynikající praxe zabraňující zasekávání UI lišty.
- **Zranitelnost Timegrapheru:** V `/api/agent/timegrapher/route.ts:26` je voláno `JSON.parse(o.timegrapher_in)` bez `try/catch`. Pokud by agent zaslal poškozený řetězec, celý endpoint `GET /api/agent/timegrapher` selže s 500 pro všechny hodinky na ponku!

### 4.3. Meta Instagram Graph API (`src/lib/metaTokenDaemon.ts`)
- **Síťové timeouty:** Volání `fetch(url)` pro výměnu tokenu na `graph.facebook.com` nemá nastaven žádný timeout ani signal. Pokud dojde k výpadku DNS nebo blokaci na firewallu, thread zůstane viset.
- **Doporučení:** Doplnit `AbortSignal.timeout(10000)` na všech externích voláních.

---

## 5. Doporučený Prioritní Akční Plán Nápravy

1. **Fáze 1 – Okamžitá eliminace kritických zranitelností (Den 1):**
   - [ ] Opravit Command Injection v `src/app/api/media/render/route.ts` (nahradit `exec` za `execFile` bez shellu).
   - [ ] Zabezpečit `src/app/api/media/video/route.ts` proti Path Traversal (omezit přístup striktně do `Workspace`).
   - [ ] Přidat `src/middleware.ts` a nasadit povinnou ateliérovou autentizaci pro dashboard a API.

2. **Fáze 2 – Datová integrita & XSS (Den 2):**
   - [ ] Ošetřit Stored XSS v `src/app/api/orders/[id]/protocol/route.ts` escapováním všech polí.
   - [ ] Opravit TOCTOU race condition v `src/app/api/inventory/assign/route.ts` použitím interaktivní transakce a atomického decrementu.
   - [ ] Doplnit generování `trackingToken` při `POST /api/orders`.
   - [ ] Zapnout `PRAGMA foreign_keys = ON;` v `src/lib/prisma.ts`.

3. **Fáze 3 – Validace a odolnost (Den 3):**
   - [ ] Zpřísnit `OrderUpdateSchema` v `src/lib/zodSchemas.ts` a odstranit pole způsobující runtime pády Prisma ORM.
   - [ ] Nastavit limity velikosti a kontrolu MIME typů v `src/app/api/drop/upload/route.ts`.
   - [ ] Opravit logickou chybu v `src/app/api/eshop/sync/route.ts`.
   - [ ] Přidat `.db` do `.gitignore`.

---
*Zprávu vypracoval Backend, API & Security Auditor Subagent pro projekt Aurivon Hub.*
