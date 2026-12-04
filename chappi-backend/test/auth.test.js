const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config');
const { createOtpDelivery } = require('../src/otp');
const { clientAddress } = require('../src/auth-rate-limit');

const baseEnv = { DATABASE_URL: 'postgres://localhost/chappi', OTP_SECRET: 'x'.repeat(32), OTP_PROVIDER: 'termii', NODE_ENV: 'production', TERMII_BASE_URL: 'https://api.example.com', TERMII_API_KEY: 'test-key', TERMII_SENDER_ID: 'Chappi' };

test('Termii configuration requires credentials and a safe HTTPS origin', () => {
  for (const override of [
    { TERMII_API_KEY: '' }, { TERMII_BASE_URL: 'http://example.com' },
    { TERMII_BASE_URL: 'https://example.com/path' }, { TERMII_SENDER_ID: 'x' },
  ]) assert.throws(() => loadConfig({ ...baseEnv, ...override }));
  assert.equal(loadConfig(baseEnv).termii.baseUrl, 'https://api.example.com');
});

test('Termii sends a branded OTP over its transactional route', async () => {
  let call;
  const delivery = createOtpDelivery(loadConfig(baseEnv), async (url, options) => {
    call = { url, options };
    return { ok: true };
  });
  await delivery.send('+2348012345678', '123456');
  assert.equal(call.url, 'https://api.example.com/api/sms/send');
  assert.equal(call.options.redirect, 'error');
  assert.deepEqual(JSON.parse(call.options.body), {
    api_key: 'test-key', to: '2348012345678', from: 'Chappi',
    sms: 'Your Chappi verification code is 123456. It expires in 10 minutes. Do not share it.',
    type: 'plain', channel: 'dnd',
  });
});

test('Termii rejects provider and network failures without exposing provider details', async () => {
  for (const fetchImpl of [async () => ({ ok: false, status: 401 }), async () => { throw new Error('secret data'); }]) {
    const delivery = createOtpDelivery(loadConfig(baseEnv), fetchImpl);
    await assert.rejects(delivery.send('+2348012345678', '123456'), error => error.status === 503 && !error.message.includes('secret'));
  }
});

test('only an explicitly trusted proxy can supply a single client IP', () => {
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.8' } };
  assert.equal(clientAddress(req, null), '127.0.0.1');
  assert.equal(clientAddress(req, '127.0.0.1'), '203.0.113.8');
  req.headers['x-forwarded-for'] = '203.0.113.8, 203.0.113.9';
  assert.throws(() => clientAddress(req, '127.0.0.1'), /Invalid client address/);
});
