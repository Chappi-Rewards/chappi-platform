const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { Pool } = require('pg');
const { limit } = require('../src/auth-rate-limit');

const databaseUrl = process.env.TEST_DATABASE_URL;

test('accounts, ledger, purchases, catalogue and notifications against PostgreSQL', { skip: !databaseUrl, timeout: 30000 }, async t => {
  const pool = new Pool({ connectionString: databaseUrl });
  const phones = [];
  const merchantIds = [];
  const productIds = [];
  let child;
  let bucket;
  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    if (phones.length) {
      const users = await pool.query('SELECT id FROM users WHERE phone = ANY($1::text[])', [phones]);
      const ids = users.rows.map(row => row.id);
      await pool.query('DELETE FROM notifications WHERE user_id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM shopping_list_items WHERE user_id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM products WHERE id = ANY($1::bigint[])', [productIds]);
      await pool.query('DELETE FROM purchase_qr_tokens WHERE purchase_id IN (SELECT id FROM purchases WHERE merchant_id = ANY($1::bigint[]))', [merchantIds]);
      await pool.query('DELETE FROM purchases WHERE merchant_id = ANY($1::bigint[])', [merchantIds]);
      await pool.query('DELETE FROM merchants WHERE id = ANY($1::bigint[])', [merchantIds]);
      await pool.query('DELETE FROM checkins WHERE user_id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM ledger_entries WHERE user_id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM sessions WHERE user_id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [ids]);
      await pool.query('DELETE FROM verification_codes WHERE phone = ANY($1::text[])', [phones]);
    }
    if (bucket) await pool.query('DELETE FROM auth_rate_limits WHERE bucket = $1', [bucket]);
    await pool.end();
  });
  const migrationDirectory = path.join(__dirname, '..', 'migrations');
  for (const file of (await fs.readdir(migrationDirectory)).filter(file => /^\d+.*\.sql$/.test(file)).sort()) {
    await pool.query(await fs.readFile(path.join(migrationDirectory, file), 'utf8'));
  }
  const bucketSecret = crypto.randomBytes(32).toString('hex');
  const bucketValue = crypto.randomBytes(16).toString('hex');
  bucket = crypto.createHmac('sha256', bucketSecret).update(`test:phone:${bucketValue}`).digest('hex');
  const attempts = await Promise.allSettled(Array.from({ length: 10 }, () => limit(pool, bucketSecret, 'test', 'phone', bucketValue, 5)));
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 5);
  assert.equal(attempts.filter(result => result.status === 'rejected' && result.reason.status === 429).length, 5);
  await pool.query("UPDATE auth_rate_limits SET window_started_at = now() - interval '61 minutes' WHERE bucket = $1", [bucket]);
  await limit(pool, bucketSecret, 'test', 'phone', bucketValue, 5);

  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'development', OTP_PROVIDER: 'development', OTP_SECRET: 'test-secret-with-at-least-32-characters', HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch {}
    if (i === 99) throw new Error(`Backend did not start: ${output}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  async function request(route, { method = 'GET', body, token } = {}) {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  async function register() {
    const phone = `+23480${String(crypto.randomInt(10000000, 100000000))}`;
    phones.push(phone);
    assert.equal((await request('/auth/request-code', { method: 'POST', body: { phone } })).status, 200);
    assert.equal((await request('/auth/request-code', { method: 'POST', body: { phone } })).status, 429);
    let match;
    for (let i = 0; i < 100 && !match; i++) {
      match = output.match(new RegExp(`Verification code for \\${phone}: (\\d{6})`));
      if (!match) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(match, 'development code is printed by the backend');
    const result = await request('/auth/verify-code', { method: 'POST', body: { phone, code: match[1] } });
    assert.equal(result.status, 200);
    assert.equal((await request('/auth/verify-code', { method: 'POST', body: { phone, code: match[1] } })).status, 401);
    return { phone, token: result.body.token };
  }

  assert.equal((await request('/account')).status, 401);
  const first = await register();
  assert.deepEqual((await request('/account', { token: first.token })).body, { phone: first.phone, name: null, homeArea: null, consentAt: null, consentPolicyVersion: null, points: 0, streak: 0, checkedInToday: false, unreadCount: 0 });
  const concurrent = await Promise.all([
    request('/checkins', { method: 'POST', token: first.token }),
    request('/checkins', { method: 'POST', token: first.token }),
  ]);
  assert.deepEqual(concurrent.map(result => result.status), [410, 410]);
  assert.equal((await request('/account', { token: first.token })).body.points, 0);
  assert.equal((await request('/history', { token: first.token })).body.entries.length, 0);
  assert.equal((await request('/notifications', { token: first.token })).body.notifications.length, 0);

  const milestone = await register();

  const lockedPhone = `+23480${String(crypto.randomInt(10000000, 100000000))}`;
  phones.push(lockedPhone);
  assert.equal((await request('/auth/request-code', { method: 'POST', body: { phone: lockedPhone } })).status, 200);
  let lockedCode;
  for (let i = 0; i < 100 && !lockedCode; i++) {
    lockedCode = output.match(new RegExp(`Verification code for \\${lockedPhone}: (\\d{6})`));
    if (!lockedCode) await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(lockedCode);
  const wrongCode = lockedCode[1] === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) {
    assert.equal((await request('/auth/verify-code', { method: 'POST', body: { phone: lockedPhone, code: wrongCode } })).status, 401);
  }
  assert.equal((await request('/auth/verify-code', { method: 'POST', body: { phone: lockedPhone, code: lockedCode[1] } })).status, 401);
  for (let i = 0; i < 14; i++) {
    assert.equal((await request('/auth/verify-code', { method: 'POST', body: { phone: lockedPhone, code: wrongCode } })).status, 401);
  }
  assert.equal((await request('/auth/verify-code', { method: 'POST', body: { phone: lockedPhone, code: wrongCode } })).status, 429);
  for (let i = 0; i < 4; i++) {
    assert.equal((await request('/auth/request-code', { method: 'POST', body: { phone: lockedPhone } })).status, 429);
  }
  const rateLimited = await request('/auth/request-code', { method: 'POST', body: { phone: lockedPhone } });
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.body.error, 'Too many requests. Please try again later.');

  const createMerchant = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'create-merchant.js'), 'Test merchant'], {
    env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8',
  });
  assert.equal(createMerchant.status, 0, createMerchant.stderr);
  const merchantId = /Created merchant (\d+)/.exec(createMerchant.stdout)?.[1];
  const merchantKey = /(?:^|\n)([a-f0-9]{64})\s*$/.exec(createMerchant.stdout)?.[1];
  assert.ok(merchantId);
  merchantIds.push(merchantId);
  assert.ok(merchantKey);
  assert.equal((await request('/stores', { token: first.token })).body.stores.some(store => store.id === merchantId), true);
  assert.equal((await request('/merchant/purchases', { method: 'POST', body: { reference: 'receipt-1', amountKobo: 2599 } })).status, 401);
  const issued = await Promise.all([
    request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'receipt-1', amountKobo: 2599 } }),
    request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'receipt-1', amountKobo: 2599 } }),
  ]);
  assert.deepEqual(issued.map(item => item.status), [200, 200]);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'receipt-1', amountKobo: 3000 } })).status, 409);
  assert.equal((await request('/purchases/claim', { method: 'POST', token: first.token, body: { qrPayload: 'not-a-chappi-code' } })).status, 400);
  const claims = await Promise.all([
    request('/purchases/claim', { method: 'POST', token: first.token, body: { qrPayload: issued[0].body.qrPayload } }),
    request('/purchases/claim', { method: 'POST', token: milestone.token, body: { qrPayload: issued[1].body.qrPayload } }),
  ]);
  assert.deepEqual(claims.map(item => item.status).sort(), [200, 409]);
  assert.equal(claims.find(item => item.status === 200).body.awarded, 2);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'receipt-1', amountKobo: 2599 } })).status, 409);
  const expired = await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'expired', amountKobo: 1000 } });
  await pool.query("UPDATE purchases SET expires_at = now() - interval '1 second' WHERE merchant_id = $1 AND external_reference = 'expired'", [merchantId]);
  assert.equal((await request('/purchases/claim', { method: 'POST', token: first.token, body: { qrPayload: expired.body.qrPayload } })).status, 410);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'expired', amountKobo: 1000 } })).status, 410);

  const unclaimed = await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'refund-before', amountKobo: 3000 } });
  assert.equal((await request('/merchant/purchases/reverse', { method: 'POST', token: merchantKey, body: { reference: 'refund-before' } })).status, 200);
  assert.equal((await request('/purchases/claim', { method: 'POST', token: first.token, body: { qrPayload: unclaimed.body.qrPayload } })).status, 409);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'refund-before', amountKobo: 3000 } })).status, 409);
  assert.equal((await request('/merchant/purchases/reverse', { method: 'POST', token: merchantKey, body: { reference: 'missing' } })).status, 404);
  assert.equal((await request('/merchant/purchases/reverse', { method: 'POST', body: { reference: 'receipt-1' } })).status, 401);
  const otherMerchant = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'create-merchant.js'), 'Other test merchant'], {
    env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8',
  });
  assert.equal(otherMerchant.status, 0, otherMerchant.stderr);
  const otherId = /Created merchant (\d+)/.exec(otherMerchant.stdout)?.[1];
  const otherKey = /(?:^|\n)([a-f0-9]{64})\s*$/.exec(otherMerchant.stdout)?.[1];
  assert.ok(otherId && otherKey);
  merchantIds.push(otherId);
  assert.equal((await request('/merchant/purchases/reverse', { method: 'POST', token: otherKey, body: { reference: 'receipt-1' } })).status, 404);

  const claimed = await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'refund-after', amountKobo: 9999 } });
  assert.equal((await request('/purchases/claim', { method: 'POST', token: reset.token, body: { qrPayload: claimed.body.qrPayload } })).body.awarded, 9);
  await pool.query('INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, -30, $2)', [resetUser.rows[0].id, 'Test spent points']);
  const beforeRefund = (await request('/account', { token: reset.token })).body.points;
  const reversals = await Promise.all(Array.from({ length: 3 }, () => request('/merchant/purchases/reverse', { method: 'POST', token: merchantKey, body: { reference: 'refund-after' } })));
  assert.deepEqual(reversals.map(result => result.status), [200, 200, 200]);
  assert.equal((await request('/account', { token: reset.token })).body.points, beforeRefund - 9);
  assert.ok((await request('/account', { token: reset.token })).body.points < 0);
  const refundHistory = await request('/history', { token: reset.token });
  assert.equal(refundHistory.body.entries.filter(entry => entry.description === 'Purchase refund').length, 1);
  assert.equal(refundHistory.body.entries.find(entry => entry.description === 'Purchase refund').points, -9);

  const race = await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'refund-race', amountKobo: 5000 } });
  const [raceClaim, raceRefund] = await Promise.all([
    request('/purchases/claim', { method: 'POST', token: milestone.token, body: { qrPayload: race.body.qrPayload } }),
    request('/merchant/purchases/reverse', { method: 'POST', token: merchantKey, body: { reference: 'refund-race' } }),
  ]);
  assert.ok([200, 409].includes(raceClaim.status));
  assert.equal(raceRefund.status, 200);
  const raceRow = await pool.query('SELECT claimed_by_user_id, reversal_ledger_entry_id, reversed_at FROM purchases WHERE merchant_id = $1 AND external_reference = $2', [merchantId, 'refund-race']);
  assert.ok(raceRow.rows[0].reversed_at);
  assert.equal(Boolean(raceRow.rows[0].claimed_by_user_id), Boolean(raceRow.rows[0].reversal_ledger_entry_id));

  const management = (action, id) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'manage-merchant.js'), action, id], {
    env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8',
  });
  const rotation = management('rotate', merchantId);
  assert.equal(rotation.status, 0, rotation.stderr);
  const newKey = /(?:^|\n)([a-f0-9]{64})\s*$/.exec(rotation.stdout)?.[1];
  assert.ok(newKey);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: merchantKey, body: { reference: 'old-key', amountKobo: 1000 } })).status, 401);
  const outstanding = await request('/merchant/purchases', { method: 'POST', token: newKey, body: { reference: 'new-key', amountKobo: 1000 } });
  assert.equal(outstanding.status, 200);
  assert.equal(management('deactivate', merchantId).status, 0);
  assert.equal((await request('/merchant/purchases', { method: 'POST', token: newKey, body: { reference: 'disabled', amountKobo: 1000 } })).status, 401);
  assert.equal((await request('/purchases/claim', { method: 'POST', token: first.token, body: { qrPayload: outstanding.body.qrPayload } })).status, 404);
  assert.notEqual(management('rotate', merchantId).status, 0);

  const productName = `Test product ${crypto.randomBytes(6).toString('hex')}`;
  const productCommand = price => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'upsert-product.js'), productName, String(price)], {
    env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8',
  });
  const productResult = productCommand(2599);
  assert.equal(productResult.status, 0, productResult.stderr);
  const productId = /Product (\d+) saved/.exec(productResult.stdout)?.[1];
  assert.ok(productId);
  productIds.push(productId);
  assert.equal((await request('/products', { token: first.token })).body.products.some(product => product.id === productId), true);
  assert.equal((await request('/shopping-list/items', { method: 'POST', token: first.token, body: { productId, quantity: -1 } })).status, 400);
  const list = await request('/shopping-list/items', { method: 'POST', token: first.token, body: { productId, quantity: 3 } });
  assert.deepEqual(list.body.estimate, { totalKobo: 7797, points: 7 });
  assert.equal((await request('/shopping-list', { token: milestone.token })).body.items.length, 0);
  assert.equal(productCommand(3999).status, 0);
  assert.deepEqual((await request('/shopping-list', { token: first.token })).body.estimate, { totalKobo: 11997, points: 11 });
  await pool.query('UPDATE products SET active = false WHERE id = $1', [productId]);
  const unavailable = await request('/shopping-list', { token: first.token });
  assert.equal(unavailable.body.estimate, null);
  assert.equal(unavailable.body.items[0].available, false);
  assert.equal((await request('/shopping-list/items', { method: 'POST', token: first.token, body: { productId, quantity: 4 } })).status, 404);
  assert.equal((await request('/shopping-list/items', { method: 'POST', token: first.token, body: { productId, quantity: 0 } })).body.items.length, 0);
  assert.equal((await request('/auth/logout', { method: 'POST', token: first.token })).status, 200);
  assert.equal((await request('/account', { token: first.token })).status, 401);
});
