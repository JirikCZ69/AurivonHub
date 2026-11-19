// Prisma 7: připojení k databázi se nastavuje tady (ne ve schema.prisma) a .env se nenačítá samo.
import { config } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

config({ path: '.env.local', quiet: true });
config({ quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Relativní cesta „file:./dev.db" platí vůči složce prisma/ (stejně jako v Prisma 6).
  datasource: { url: env('DATABASE_URL').replace(/^file:\.\//, 'file:./prisma/') },
});
