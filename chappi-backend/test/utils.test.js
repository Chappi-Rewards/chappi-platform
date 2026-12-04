const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone, codeDigest, equalHash } = require('../src/utils');
const { loadConfig } = require('../src/config');

test('normalizes Nigerian mobile numbers and rejects invalid input', () => {
  assert.equal(normalizePhone('0801 234 5678'), '+2348012345678');
  assert.equal(normalizePhone('+2348012345678'), '+2348012345678');
  assert.equal(normalizePhone('123456'), null);
  assert.equal(normalizePhone(null), null);
});

test('verification digests are bound to number and code', () => {
  const hash = codeDigest('secret', '+2348012345678', '123456');
  assert.equal(equalHash(hash, codeDigest('secret', '+2348012345678', '123456')), true);
  assert.equal(equalHash(hash, codeDigest('secret', '+2348012345678', '123457')), false);
  assert.equal(equalHash(hash, codeDigest('secret', '+2348012345679', '123456')), false);
});

test('development OTP is rejected in production', () => {
  const env = { DATABASE_URL: 'postgres://localhost/chappi', OTP_SECRET: 'x'.repeat(32), OTP_PROVIDER: 'development', NODE_ENV: 'production' };
  assert.throws(() => loadConfig(env), /cannot be enabled in production/);
});
