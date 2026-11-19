import path from 'path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * Prisma 7: klient jde přes driver adapter (better-sqlite3).
 * DATABASE_URL „file:./dev.db" se jako v Prisma 6 bere relativně ke složce prisma/ — adapter by ji jinak
 * otevřel vůči pracovní složce procesu a vytvořil prázdnou databázi.
 */
function databaseUrl(): string {
  const raw = process.env.DATABASE_URL || 'file:./dev.db';
  const file = raw.replace(/^file:/, '');
  if (path.isAbsolute(file)) return `file:${file}`;
  return `file:${path.join(process.cwd(), 'prisma', file)}`;
}

function createClient() {
  // Časy jako milisekundy (jako Prisma 6) — výchozí iso8601 by do stejných sloupců psal text.
  const adapter = new PrismaBetterSqlite3({ url: databaseUrl() }, { timestampFormat: 'unixepoch-ms' });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma || createClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

// SQLite pro souběžný provoz (WAL + čekání na zámek)
if (typeof window === 'undefined') {
  prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA busy_timeout = 10000;').catch(() => {});
}

export default prisma;
