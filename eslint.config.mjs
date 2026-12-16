import tseslint from 'typescript-eslint';
import chappi from './tools/eslint-rules/no-literal-ui-strings.mjs';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-web/**',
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
    // Expo loads its Metro and Babel configuration as CommonJS, and webpack loaders are CommonJS.
    files: ['apps/*/metro.config.js', 'apps/*/babel.config.js', 'apps/*/mts-loader.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
