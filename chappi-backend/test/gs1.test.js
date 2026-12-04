const test = require('node:test');
const assert = require('node:assert/strict');
const { validateGtin, normalizeChappiCode, normalizeProductName } = require('../src/gs1');

test('T2 GTIN validation accepts valid check digits and rejects malformed identifiers', () => {
  assert.equal(validateGtin('4006381333931').valid, true);
  assert.equal(validateGtin('4006381333932').valid, false);
  assert.equal(validateGtin('123').valid, false);
  assert.equal(validateGtin('12A456789012').valid, false);
});

test('T2 normalizes Chappi codes and product names deterministically', () => {
  assert.equal(normalizeChappiCode('  loose-rice_001  '), 'LOOSE-RICE_001');
  assert.equal(normalizeChappiCode('x'), null);
  assert.equal(normalizeProductName('  Golden  Morn!  500g  '), 'golden morn 500g');
  assert.equal(normalizeProductName('x'), null);
});
