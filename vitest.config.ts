import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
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
