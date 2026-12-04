const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;

test('T4 conversion, history and fail-closed ledger safety', { skip: !databaseUrl, timeout: 60000 }, async t => {
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = `t4_${crypto.randomBytes(8).toString('hex')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);
  const scopedUrl = url.toString();
  const pool = new Pool({ connectionString: scopedUrl });
  let server;
  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill();
      await once(server, 'exit');
    }
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  });

  const migrations = path.join(__dirname, '..', 'migrations');
  for (const file of (await fs.readdir(migrations)).filter(file => /^00[1-6].*\.sql$/.test(file)).sort()) {
    await pool.query(await fs.readFile(path.join(migrations, file), 'utf8'));
  }
  const user = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345678') RETURNING id")).rows[0];
  const zeroUser = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345679') RETURNING id")).rows[0];
  const exactUser = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345682') RETURNING id")).rows[0];
  const smallUser = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345683') RETURNING id")).rows[0];
  await pool.query("INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, 203, 'legacy reward')", [user.id]);
  await pool.query("INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, 200, 'legacy reward'), ($2, 1, 'legacy reward')", [exactUser.id, smallUser.id]);
  for (const file of (await fs.readdir(migrations)).filter(file => /^(00[7-9]|01[0-9]|02[0-4]).*\.sql$/.test(file)).sort()) {
    await pool.query(await fs.readFile(path.join(migrations, file), 'utf8'));
  }
  assert.equal(Number((await pool.query('SELECT point_balance_kobo($1) AS balance', [user.id])).rows[0].balance), 1015);

  const migrate = () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'migrate.js')], {
      env: { ...process.env, DATABASE_URL: scopedUrl }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  };
  migrate();
  assert.equal(Number((await pool.query('SELECT point_balance_kobo($1) AS balance', [exactUser.id])).rows[0].balance), 1000);
  assert.equal(Number((await pool.query('SELECT point_balance_kobo($1) AS balance', [smallUser.id])).rows[0].balance), 100);
  const opening = (await pool.query("SELECT amount_kobo::int, expires_at, created_at FROM ledger_entries_v2 WHERE source_id = $1", [`legacy:${user.id}`])).rows[0];
  assert.equal(opening.amount_kobo, 1015);
  assert.equal(opening.expires_at.getUTCFullYear(), opening.created_at.getUTCFullYear() + 1);
  assert.equal(Number((await pool.query('SELECT point_balance_kobo($1) AS balance', [user.id])).rows[0].balance), 1100);
  await pool.query("INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, 20, 'late legacy entry')", [zeroUser.id]);
  migrate();
  assert.equal(Number((await pool.query("SELECT count(*) FROM ledger_entries_v2 WHERE source_type = 'opening'")).rows[0].count), 5);
  assert.equal(Number((await pool.query('SELECT adjustment_kobo FROM legacy_points_rounding WHERE user_id = $1', [user.id])).rows[0].adjustment_kobo), 85);
  assert.equal(Number((await pool.query("SELECT count(*) FROM notifications WHERE user_id = $1 AND title = 'Your points have changed'", [user.id])).rows[0].count), 1);
  assert.equal(Number((await pool.query('SELECT point_balance_kobo($1) AS balance', [zeroUser.id])).rows[0].balance), 0);
  assert.equal(Number((await pool.query("SELECT count(*) FROM ledger_accounts WHERE name = 'Chappi launch budget' AND account_type = 'chappi_launch'")).rows[0].count), 1);

  await pool.query("UPDATE users SET name = 'Test User', home_area = 'Lagos' WHERE id = $1", [user.id]);
  assert.ok((await pool.query('SELECT profile_completed_at FROM users WHERE id = $1', [user.id])).rows[0].profile_completed_at);
  await pool.query("UPDATE users SET name = 'Renamed User' WHERE id = $1", [user.id]);
  const newUser = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345680') RETURNING id")).rows[0];
  assert.equal(Number((await pool.query('SELECT count(*) FROM ledger_accounts WHERE owner_user_id = $1', [newUser.id])).rows[0].count), 1);

  const shopper = (await pool.query('SELECT id FROM ledger_accounts WHERE owner_user_id = $1', [user.id])).rows[0].id;
  const platform = (await pool.query("SELECT id FROM ledger_accounts WHERE account_type = 'platform' LIMIT 1")).rows[0].id;
  await assert.rejects(pool.query(`
    INSERT INTO ledger_entries_v2 (debit_account_id, credit_account_id, amount_kobo, source_type, funder_type)
    VALUES ($1, $2, 100, 'redemption', 'chappi_launch')`, [shopper, platform]), /unavailable pending funding/);

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')", [tokenHash, user.id]);
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DATABASE_URL: scopedUrl, OTP_SECRET: 'test-secret-with-at-least-32-characters',
      OTP_PROVIDER: 'disabled', NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port), CHAPPI_OPS_SECRET: 'test-ops-secret' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch {}
    if (i === 99) throw new Error(`Backend did not start: ${output}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  async function request(route, method = 'GET', body) {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-chappi-ops-secret': 'test-ops-secret' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  assert.equal((await request('/account')).body.points, 11);
  const history = (await request('/history')).body.entries;
  assert.equal(history.length, 2);
  assert.equal(history[0].points, 0.85);
  assert.equal(history[0].funderType, 'chappi_launch');
  assert.equal(history[0].funderName, 'Chappi launch budget');
  assert.ok(history[0].expiresAt);
  assert.equal(new Date(history[0].expiresAt).getTime(), opening.expires_at.getTime());
  await assert.rejects(pool.query("UPDATE ledger_entries_v2 SET expires_at = now() WHERE source_id = $1", [`legacy:${user.id}`]), /append-only/);
  await assert.rejects(pool.query("DELETE FROM ledger_entries_v2 WHERE source_id = $1", [`legacy:${user.id}`]), /append-only/);
  const launch = (await pool.query("SELECT id FROM ledger_accounts WHERE name = 'Chappi launch budget' AND account_type = 'chappi_launch' LIMIT 1")).rows[0].id;
  await pool.query(`
    INSERT INTO ledger_entries_v2 (debit_account_id, credit_account_id, amount_kobo, source_type, source_id, funder_type, expires_at)
    VALUES ($1, $2, 100, 'opening', 'expired-test', 'chappi_launch', now() - interval '1 second')`, [launch, shopper]);
  assert.equal((await request('/account')).body.points, 11);
  assert.equal((await request('/purchases/claim', 'POST', { qrPayload: 'chappi:sale:test' })).status, 503);
  assert.equal((await request('/redemptions/execute', 'POST', {})).status, 503);
  assert.equal((await request('/ops/campaigns', 'POST', {})).status, 503);

  await pool.query('ALTER TABLE ledger_entries_v2 DISABLE TRIGGER ledger_safety_gate');
  try {
    await pool.query(`
      INSERT INTO ledger_entries_v2 (debit_account_id, credit_account_id, amount_kobo, source_type, funder_type)
      VALUES ($1, $2, 100, 'redemption', 'chappi_launch')`, [shopper, platform]);
  } finally {
    await pool.query('ALTER TABLE ledger_entries_v2 ENABLE TRIGGER ledger_safety_gate');
  }
  const unavailable = await request('/account');
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.body.error, /reconciliation/);
  assert.equal((await request('/history')).body.entries.length, 4);

  const negativeUser = (await pool.query("INSERT INTO users (phone) VALUES ('+2348012345681') RETURNING id")).rows[0];
  await pool.query("INSERT INTO ledger_entries (user_id, half_points, description) VALUES ($1, -1, 'legacy adjustment')", [negativeUser.id]);
  const failedMigration = spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'migrate.js')], {
    env: { ...process.env, DATABASE_URL: scopedUrl }, encoding: 'utf8',
  });
  assert.notEqual(failedMigration.status, 0);
  assert.match(failedMigration.stderr, /negative legacy points/);
  assert.equal(Number((await pool.query('SELECT count(*) FROM legacy_points_conversions WHERE user_id = $1', [negativeUser.id])).rows[0].count), 0);
});
