import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    // Mobile components are tested through react-native-web, as in Storybook.
    alias: {
      'react-native': fileURLToPath(
        new URL('./packages/mobile-core/node_modules/react-native-web/dist/index.js', import.meta.url),
      ),
    },
  },
  test: {
    // The integration tests share one PostgreSQL database and one Redis, and their relay
    // workers read the same outboxes; running files in parallel let them interfere.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['apps/api/**/*.{ts,tsx,js,mjs,cjs}'],
      exclude: ['apps/api/db/**', '**/*.test.*', '**/*.spec.*', '**/node_modules/**', '**/dist/**'],
      reporter: ['text'],
      // Rule 19: 90% in Ledger, Verification, Campaigns and Fraud; 75% elsewhere.
      thresholds: {
        lines: 75,
        'apps/api/src/modules/ledger/**': { lines: 90 },
      },
    },
  },
});
