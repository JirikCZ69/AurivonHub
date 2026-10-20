import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma = globalForPrisma.prisma || new PrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

// Optimize SQLite for high concurrency (WAL mode + 5s timeout)
if (typeof window === 'undefined') {
  prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA synchronous = NORMAL;').catch(() => {});
  prisma.$queryRawUnsafe('PRAGMA busy_timeout = 10000;').catch(() => {});
}

export default prisma;
