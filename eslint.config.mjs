import tseslint from 'typescript-eslint';
import chappi from './tools/eslint-rules/no-literal-ui-strings.mjs';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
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
  {
    // The current shopper app as brought in by T02A, with its text in the component. T20 moves
    // its text into the language packs; until then this one file is exempt.
    files: ['apps/shopper-app/App.tsx'],
    rules: { 'chappi/no-literal-ui-strings': 'off' },
  },
  {
    // Expo loads its Metro and Babel configuration as CommonJS, and webpack loaders are CommonJS.
    files: ['apps/*/metro.config.js', 'apps/*/babel.config.js', 'apps/*/mts-loader.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
