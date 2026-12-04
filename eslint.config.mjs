import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', 'apps/api/db/**', 'tests/fixtures/**'] },
  ...tseslint.configs.recommended,
];
