/**
 * Nahrávání dlouhých videí z iPhonu po 8MB kouscích (klient).
 *  - výpadek sítě / zamčený telefon: čeká a pokračuje od bajtu, který server skutečně má,
 *  - obnovení stránky: po znovuvybrání stejného souboru server vrátí rozpracované nahrávání,
 *  - během nahrávání drží obrazovku rozsvícenou (Wake Lock), aby iOS nepozastavil stránku.
 */
export interface UploadProgress { received: number; size: number; retrying: boolean; reason?: string }
export interface UploadResult { duplicate: boolean; fileId: number }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Když se během odesílání kousku 45 s nepohne ani bajt, spojení je mrtvé (fetch by čekal donekonečna). */
const STALL_MS = 45_000;

/**
 * Jeden kousek přes XHR: průběh i uvnitř 8MB kousku (na pomalé lince se jinak číslo dlouho nehne)
 * a hlídání zaseknutí — tiše umřelé spojení se zruší a jde se znovu od pozice, kterou server má.
 *
 * Safari na iPhonu po velkém PUT dostane celou odpověď, ale XHR uvízne v readyState 3 a onload
 * nepřijde (ověřeno na iPhonu 13 přes LAN). Proto se odpověď bere, jakmile je v ní kompletní JSON
 * se stavem nahrávání, a visící spojení se pak zavře (jinak by blokovalo další požadavky).
 */
function putChunk(url: string, body: Blob, onSent: (bytes: number) => void, signal?: AbortSignal) {
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    let stalled = false;
    let settled = false;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; xhr.abort(); }, STALL_MS); };
    const onAbort = () => xhr.abort();
    const done = () => { settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    /** Kompletní JSON odpověď → hotovo (i když prohlížeč ještě čeká na konec spojení). */
    const tryFinish = () => {
      if (settled || xhr.readyState < 3 || !xhr.status) return;
      let parsed: Record<string, unknown>;
      try { parsed = JSON.parse(xhr.responseText); } catch { return; } // tělo ještě není celé
      if (!parsed || typeof parsed !== 'object') return;
      // Stav číst PŘED abort() — abort ho vynuluje na 0.
      const status = xhr.status;
      done();
      if (xhr.readyState !== 4) { xhr.onabort = null; xhr.onerror = null; xhr.abort(); }
      resolve({ status, body: parsed });
    };
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = e => { arm(); onSent(e.loaded); };
    xhr.onprogress = () => { arm(); tryFinish(); };
    xhr.onreadystatechange = tryFinish;
    xhr.onload = () => {
      if (settled) return;
      tryFinish();
      if (!settled) { done(); resolve({ status: xhr.status, body: {} }); } // ne-JSON odpověď
    };
    xhr.onerror = () => { if (settled) return; done(); reject(new Error('Spojení přerušeno')); };
    xhr.onabort = () => {
      if (settled) return;
      done();
      reject(stalled ? new Error('Spojení se zaseklo') : new DOMException('Zrušeno', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort);
    arm();
    xhr.send(body);
  });
}

async function json(res: Response) {
  return res.json().catch(() => ({} as Record<string, unknown>));
}

export async function uploadVideoResumable(
  file: File,
  orderId: number,
  onProgress: (p: UploadProgress) => void,
  signal?: AbortSignal,
  zaznamId?: number,
): Promise<UploadResult> {
  const reg = await fetch('/api/recordings/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId, zaznamId, name: file.name, size: file.size, lastModified: file.lastModified }),
    signal,
  });
  const r = await json(reg);
  if (!reg.ok) throw new Error(String(r.error || `HTTP ${reg.status}`));
  if (r.duplicate) {
    onProgress({ received: file.size, size: file.size, retrying: false });
    return { duplicate: true, fileId: Number(r.fileId) };
  }

  const uploadId = String(r.uploadId);
  const chunk = Number(r.chunkSize) || 8 * 1024 * 1024;
  let offset = Number(r.received) || 0;
  let failures = 0;
  onProgress({ received: offset, size: file.size, retrying: false });

  while (offset < file.size) {
    if (signal?.aborted) throw new DOMException('Zrušeno', 'AbortError');
    const end = Math.min(offset + chunk, file.size);
    const base = offset;
    try {
      const res = await putChunk(`/api/recordings/upload/${uploadId}?offset=${offset}`, file.slice(offset, end),
        sent => onProgress({ received: base + sent, size: file.size, retrying: false }), signal);
      const d = res.body;
      if ((res.status >= 200 && res.status < 300 || res.status === 409) && Number.isFinite(Number(d.received))) {
        offset = Number(d.received);
        failures = 0;
        onProgress({ received: offset, size: file.size, retrying: false });
        if (d.done) break;
        continue;
      }
      // Chyby, které opakování nespraví (neplatný soubor, nepřihlášeno…).
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        throw Object.assign(new Error(String(d.error || `HTTP ${res.status}`)), { fatal: true });
      }
      throw new Error(String(d.error || `HTTP ${res.status}`));
    } catch (err) {
      if ((err as { fatal?: boolean }).fatal || (err as Error).name === 'AbortError') throw err;
      // Síť vypadla / spojení se zaseklo / telefon zamčený: počkat a zjistit, kolik server skutečně má.
      failures++;
      onProgress({ received: offset, size: file.size, retrying: true, reason: (err as Error).message });
      await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures - 1, 5)));
      if (failures > 120) throw new Error('Spojení se serverem se nedaří obnovit. Vyberte soubor znovu — naváže se.');
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 15_000);
      const fwd = () => ctl.abort();
      signal?.addEventListener('abort', fwd);
      try {
        const st = await fetch(`/api/recordings/upload/${uploadId}`, { signal: ctl.signal, cache: 'no-store' });
        if (st.ok) offset = Number((await json(st)).received) || offset;
      } catch { /* zkusí se znovu v další smyčce */ } finally {
        clearTimeout(t);
        signal?.removeEventListener('abort', fwd);
      }
    }
  }
  return { duplicate: false, fileId: Number(r.fileId) };
}

/** Umí stránka sama držet displej rozsvícený? (Wake Lock jde jen na https.) */
export function canKeepScreenAwake() {
  return typeof window !== 'undefined' && window.isSecureContext && 'wakeLock' in navigator;
}

/**
 * Drží displej rozsvícený, dokud nevoláte release(). Po návratu do aplikace zámek obnoví.
 * Na http (Hub přes IP adresu) Wake Lock v Safari neexistuje — iPhone se po minutě zamkne a nahrávání
 * se zastaví. Záloha: neviditelné tiché video ve smyčce (iOS při přehrávání videa displej nezhasíná).
 * Musí se volat přímo z kliknutí (iOS jinak video nepustí).
 */
export function keepScreenAwake() {
  type WakeLock = { release: () => Promise<void> };
  const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLock> } };
  let lock: WakeLock | null = null;
  let active = true;
  let video: HTMLVideoElement | null = null;

  if (!canKeepScreenAwake()) {
    video = document.createElement('video');
    video.src = '/keep-awake.mp4';
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('aria-hidden', 'true');
    // Mimo obrazovku, ale ne display:none (to by iOS přehrávání zastavil).
    Object.assign(video.style, { position: 'fixed', left: '-100px', top: '0', width: '1px', height: '1px', opacity: '0.01', pointerEvents: 'none' });
    document.body.appendChild(video);
    video.play().catch(() => {});
  }

  const acquire = () => {
    if (!active) return;
    if (video) { video.play().catch(() => {}); return; }
    nav.wakeLock?.request('screen').then(l => { lock = l; }).catch(() => {});
  };
  const onVis = () => { if (document.visibilityState === 'visible') acquire(); };
  acquire();
  document.addEventListener('visibilitychange', onVis);
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', onVis);
    lock?.release().catch(() => {});
    if (video) { video.pause(); video.remove(); }
  };
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.max(0, Math.round(n / 1024))} kB`;
}
