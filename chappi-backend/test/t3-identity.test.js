const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;

test('T3 identity profile, consent, withdrawal, deletion and re-registration lifecycle', { skip: !databaseUrl, timeout: 30000 }, async t => {
  const pool = new Pool({ connectionString: databaseUrl });
  const suffix = crypto.randomBytes(6).toString('hex');
  const phone = `+23480${crypto.randomInt(10000000, 100000000)}`;

  t.after(async () => {
    await pool.query('DELETE FROM consent_records WHERE user_id IN (SELECT id FROM users WHERE phone LIKE $1)', [`%${suffix}%`]);
    await pool.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE phone LIKE $1)', [`%${suffix}%`]);
    await pool.query('DELETE FROM ledger_entries_v2 WHERE debit_account_id IN (SELECT id FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone LIKE $1)) OR credit_account_id IN (SELECT id FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone LIKE $1))', [`%${suffix}%`]);
    await pool.query('DELETE FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone LIKE $1)', [`%${suffix}%`]);
    await pool.query('DELETE FROM users WHERE phone LIKE $1 OR phone = $2', [`%${suffix}%`, phone]);
    await pool.end();
  });

  const created = await pool.query(`INSERT INTO users (phone) VALUES ($1) RETURNING id`, [phone]);
  const userId = created.rows[0].id;

  await assert.rejects(
    pool.query(`UPDATE users SET name = 'x' WHERE id = $1`, [userId]),
    /users_name_format/
  );
  await assert.rejects(
    pool.query(`UPDATE users SET home_area = 'x' WHERE id = $1`, [userId]),
    /users_home_area_format/
  );

  await pool.query(`UPDATE users SET name = 'Najah', home_area = 'Lekki' WHERE id = $1`, [userId]);
  const profile = await pool.query(`SELECT name, home_area, profile_completed_at FROM users WHERE id = $1`, [userId]);
  assert.equal(profile.rows[0].name, 'Najah');
  assert.equal(profile.rows[0].home_area, 'Lekki');
  assert.ok(profile.rows[0].profile_completed_at);

  await pool.query(`UPDATE users SET consent_at = now(), consent_policy_version = 'ndpa-2026-v1', consent_source = 'shopper_app' WHERE id = $1`, [userId]);
  await pool.query(`INSERT INTO consent_records (user_id, policy_version, consented, source) VALUES ($1, 'ndpa-2026-v1', true, 'shopper_app')`, [userId]);

  const consent = await pool.query(`SELECT consent_at, consent_policy_version FROM users WHERE id = $1`, [userId]);
  assert.ok(consent.rows[0].consent_at);
  assert.equal(consent.rows[0].consent_policy_version, 'ndpa-2026-v1');

  await pool.query(`BEGIN`);
  try {
    await pool.query(`UPDATE consent_records SET withdrawn_at = now() WHERE user_id = $1 AND consented = true AND withdrawn_at IS NULL`, [userId]);
    await pool.query(`INSERT INTO consent_records (user_id, policy_version, consented, source) VALUES ($1, 'ndpa-2026-v1', false, 'shopper_app')`, [userId]);
    await pool.query(`UPDATE users SET consent_at = NULL, consent_policy_version = NULL, consent_source = NULL WHERE id = $1`, [userId]);
    await pool.query(`COMMIT`);
  } catch (error) {
    await pool.query(`ROLLBACK`);
    throw error;
  }

  const withdrawn = await pool.query(`SELECT consent_at, consent_policy_version FROM users WHERE id = $1`, [userId]);
  assert.equal(withdrawn.rows[0].consent_at, null);
  assert.equal(withdrawn.rows[0].consent_policy_version, null);

  await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')`, [`token-${suffix}`, userId]);
  const replacementPhone = `deleted-${suffix}@deleted.invalid`;
  await pool.query(`
    UPDATE users SET
      phone = $2, name = NULL, home_area = NULL, consent_at = NULL,
      consent_policy_version = NULL, consent_source = NULL,
      transaction_pin_hash = NULL, deleted_at = now(), account_deleted_at = now()
    WHERE id = $1
  `, [userId, replacementPhone]);
  await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);

  const deleted = await pool.query(`SELECT deleted_at, account_deleted_at, name, home_area, consent_at FROM users WHERE id = $1`, [userId]);
  assert.ok(deleted.rows[0].deleted_at);
  assert.ok(deleted.rows[0].account_deleted_at);
  assert.equal(deleted.rows[0].name, null);
  assert.equal(deleted.rows[0].home_area, null);
  assert.equal(deleted.rows[0].consent_at, null);

  const sessionCount = await pool.query(`SELECT count(*)::int AS count FROM sessions WHERE user_id = $1`, [userId]);
  assert.equal(sessionCount.rows[0].count, 0);

  const recreated = await pool.query(`INSERT INTO users (phone, name, home_area, consent_at, consent_policy_version) VALUES ($1, 'New User', 'Ikeja', now(), 'ndpa-2026-v1') RETURNING id`, [phone]);
  assert.notEqual(recreated.rows[0].id, userId);

  const activeSession = await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day') RETURNING token_hash`, [`active-${suffix}`, recreated.rows[0].id]);
  assert.equal(activeSession.rows.length, 1);

  await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [recreated.rows[0].id]);
  await pool.query(`DELETE FROM consent_records WHERE user_id = $1`, [recreated.rows[0].id]);
  await pool.query(`DELETE FROM ledger_accounts WHERE owner_user_id = $1`, [recreated.rows[0].id]);
});
