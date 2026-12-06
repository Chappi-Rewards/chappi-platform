import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import chappi from '../tools/eslint-rules/no-literal-ui-strings.mjs';

const config = [
  {
    files: ['**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { chappi },
    rules: { 'chappi/no-literal-ui-strings': 'error' },
  },
];

function problems(code) {
  return new Linter({ configType: 'flat' }).verify(code, config, 'Screen.tsx');
}

test('fails on text written in a component', () => {
  const found = problems(`
    export const A = () => <Button label="Pay now">Confirm sale</Button>;
    export const B = () => <Input placeholder={'Search products'} />;
    export const C = () => <Text>{'Sale confirmed'}</Text>;
    export const D = () => <Img alt={\`Shop front\`} aria-label="Shop" />;
  `);
  assert.deepEqual(
    found.map((p) => p.message.match(/"(.*)"/)[1]),
    [
      'Pay now',
      'Confirm sale',
      'Search products',
      'Sale confirmed',
      'Shop front',
      'Shop',
    ],
  );
});

test('passes when text comes from a language pack', () => {
  const found = problems(`
    export const A = ({ t }) => (
      <Button label={t('action.confirm')} testID="confirm" variant="primary">
        {t('action.continue')} {' '} {formatNaira(125000)} {'₦'} {123}
      </Button>
    );
  `);
  assert.deepEqual(found, []);
});
