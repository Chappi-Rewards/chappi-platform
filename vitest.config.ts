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
    coverage: {
      provider: 'v8',
      include: ['apps/api/**/*.{ts,tsx,js,mjs,cjs}'],
      exclude: ['apps/api/db/**', '**/*.test.*', '**/*.spec.*', '**/node_modules/**', '**/dist/**'],
      reporter: ['text'],
      thresholds: { lines: 75 },
    },
  },
});
