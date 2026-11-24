import path from 'path';
import { defineConfig } from 'vitest/config';

// Testy běží nad vlastní prázdnou databází (tests/setup.ts), nikdy nad prisma/dev.db.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/globalSetup.ts'],
    setupFiles: ['tests/setup.ts'],
    fileParallelism: false,
  },
});
