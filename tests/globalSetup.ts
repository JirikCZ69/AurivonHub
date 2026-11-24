import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** Prázdná databáze podle schématu v dočasné složce; po testech se smaže. */
export default function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurivon-test-'));
  const url = `file:${path.join(dir, 'test.db').replace(/\\/g, '/')}`;
  process.env.TEST_DATABASE_URL = url;
  const prismaCli = path.resolve('node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'db', 'push'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  fs.mkdirSync(path.join(dir, 'workspace'));
  process.env.TEST_DIR = dir;
  return () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
