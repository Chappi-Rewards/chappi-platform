import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const cli = 'node_modules/dependency-cruiser/bin/dependency-cruise.mjs';
const fixture = 'tests/fixtures/apps/api/src/modules';

function cruise(file) {
  return spawnSync(process.execPath, [cli, '--config', '.dependency-cruiser.cjs', file], {
    encoding: 'utf8',
  });
}

test('allows imports through another module public interface', () => {
  const result = cruise(`${fixture}/orders/allowed.ts`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test('allows a module to import its own internals', () => {
  const result = cruise(`${fixture}/catalogue/same.ts`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test('rejects imports of another module internal file', () => {
  const result = cruise(`${fixture}/orders/forbidden.ts`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /module-public-interface-only/);
});
