import assert from 'node:assert/strict';
import test from 'node:test';

test('CI rejects a failing test', () => {
  assert.equal(1, 2);
});
