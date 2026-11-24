import path from 'path';

const dir = process.env.TEST_DIR;
const url = process.env.TEST_DATABASE_URL;
if (!dir || !url) throw new Error('Chybí testovací databáze — spouštějte přes npm test.');

// Zápisy do public/ a uploads jdou do dočasné složky, i kdyby testy někdo spustil v ostrém Hubu.
process.chdir(dir);
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = 'testovaci-tajemstvi-jen-pro-vitest-0123456789';
process.env.HUB_AGENT_KEY = 'testovaci-agent-klic';
process.env.AURIVON_WORKSPACE_ROOT = path.join(dir, 'workspace');
process.env.STATIC_SITE_INVENTORY_PATH = path.join(dir, 'web', 'assets', 'js', 'inventory.js');
