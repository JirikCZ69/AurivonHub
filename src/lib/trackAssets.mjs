/** Soubory z /_next/static, které potřebuje zákaznická stránka /track — nic dalšího z Hubu se ven nevydá. */
import fs from 'node:fs';
import path from 'node:path';

const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

function load(dir) {
  const next = path.join(dir, '.next');
  const manifest = read(path.join(next, 'server', 'app', 'track', '[token]', 'page_client-reference-manifest.js'));
  let root = {};
  try { root = JSON.parse(read(path.join(next, 'build-manifest.json')) || '{}'); } catch { /* bez buildu nic nepovolit */ }
  const allowed = new Set([...(root.rootMainFiles ?? []), ...(root.polyfillFiles ?? [])]);
  for (const m of manifest.matchAll(/static\/(?:chunks|css)\/[\w~.-]+\.(?:js|css)/g)) allowed.add(m[0]);
  return allowed;
}

/** @returns {(file: string) => boolean} */
export function trackAssets(dir) {
  let allowed = load(dir);
  let build = read(path.join(dir, '.next', 'BUILD_ID'));
  let checked = Date.now();
  return file => {
    if (Date.now() - checked > 10_000) { // po novém buildu
      checked = Date.now();
      const now = read(path.join(dir, '.next', 'BUILD_ID'));
      if (now !== build) { build = now; allowed = load(dir); }
    }
    return allowed.has(file) || /^static\/media\/[\w~.-]+\.woff2$/.test(file);
  };
}
