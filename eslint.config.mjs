import tseslint from 'typescript-eslint';
import chappi from './tools/eslint-rules/no-literal-ui-strings.mjs';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/storybook-static/**',
      'apps/api/db/**',
      'tests/fixtures/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['apps/**/*.{jsx,tsx}', 'packages/**/*.{jsx,tsx}'],
    ignores: ['**/*.test.{jsx,tsx}'],
    plugins: { chappi },
    rules: { 'chappi/no-literal-ui-strings': 'error' },
  },
];
