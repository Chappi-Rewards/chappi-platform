const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;

test('T1 canonical core records, invariants and ledger expiry', { skip: !databaseUrl, timeout: 30000 }, async t => {
  const pool = new Pool({ connectionString: databaseUrl });
  const suffix = crypto.randomBytes(6).toString('hex');
  const phone = `+23480${crypto.randomInt(10000000, 100000000)}`;

  t.after(async () => {
    await pool.query("DELETE FROM platform_events WHERE aggregate_id LIKE $1", [`t1-${suffix}%`]);
    await pool.query('DELETE FROM sale_lines WHERE sale_id IN (SELECT id FROM sales WHERE external_reference LIKE $1)', [`t1-${suffix}%`]);
    await pool.query('DELETE FROM sales WHERE external_reference LIKE $1', [`t1-${suffix}%`]);
    await pool.query('DELETE FROM store_offers WHERE merchant_id IN (SELECT id FROM merchants WHERE name LIKE $1)', [`T1 %${suffix}`]);
    await pool.query("DELETE FROM master_products WHERE gtin = '1234567890123' OR gtin LIKE $1 OR chappi_code LIKE $1", [`T1-${suffix}%`]);
    await pool.query('DELETE FROM ledger_entries_v2 WHERE source_id LIKE $1', [`t1-${suffix}%`]);
    await pool.query(`
      DELETE FROM ledger_entries_v2
      WHERE debit_account_id IN (SELECT id FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone = $1))
         OR credit_account_id IN (SELECT id FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone = $1))
    `, [phone]);
    await pool.query('DELETE FROM ledger_accounts WHERE owner_user_id IN (SELECT id FROM users WHERE phone = $1)', [phone]);
    await pool.query('DELETE FROM ledger_accounts WHERE name LIKE $1', [`T1 %${suffix}%`]);
    await pool.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE phone = $1)', [phone]);
    await pool.query('DELETE FROM users WHERE phone = $1', [phone]);
    await pool.query('DELETE FROM merchants WHERE name LIKE $1', [`T1 %${suffix}%`]);
    await pool.end();
  });

  await pool.query('BEGIN');
  try {
    const merchant = await pool.query(`INSERT INTO merchants (name, api_key_hash) VALUES ($1, $2) RETURNING id`, [`T1 Merchant ${suffix}`, `hash-${suffix}`]);
    const merchantId = merchant.rows[0].id;

    await assert.rejects(
      pool.query(`INSERT INTO master_products (name, status) VALUES ($1, 'draft')`, [`T1 no identity ${suffix}`]),
      /master_products_identity/
    );

  } finally {
    await pool.query('ROLLBACK');
  }

  const user = await pool.query(`INSERT INTO users (phone, name, home_area) VALUES ($1, 'T1 User', 'Lagos') RETURNING id`, [phone]);
  const userId = user.rows[0].id;

  const account = await pool.query(`SELECT id FROM ledger_accounts WHERE account_type = 'shopper' AND owner_user_id = $1`, [userId]);
  assert.equal(account.rows.length, 1, 'T1 must create exactly one shopper ledger account');

  const productInsert = await pool.query(`
    INSERT INTO master_products (gtin, brand, name, size, unit, category, status)
    VALUES ('1234567890123', 'T1 Brand', $1, '500g', 'pack', 'Test', 'active')
    ON CONFLICT (gtin) DO UPDATE SET name = EXCLUDED.name, status = 'active'
    RETURNING id
  `, [`T1 Product ${suffix}`]);
  const productId = productInsert.rows[0].id;

  const merchantInsert = await pool.query(`INSERT INTO merchants (name, api_key_hash) VALUES ($1, $2) RETURNING id`, [`T1 Merchant ${suffix}`, `hash-${suffix}`]);
  const merchantId = merchantInsert.rows[0].id;
  await pool.query(`INSERT INTO store_offers (merchant_id, product_id, price_kobo, stock_count) VALUES ($1, $2, 2599, 10)`, [merchantId, productId]);

  await pool.query('BEGIN');
  try {
    const sale = await pool.query(`
      INSERT INTO sales (external_reference, merchant_id, channel, verification_method, status, amount_kobo)
      VALUES ($1, $2, 'in_store', 'pending', 'pending', 5198)
      RETURNING id
    `, [`t1-${suffix}-valid`, merchantId]);
    await pool.query(`
      INSERT INTO sale_lines (sale_id, product_id, quantity, unit_price_kobo, line_total_kobo, gtin_snapshot, name_snapshot)
      VALUES ($1, $2, 2, 2599, 5198, '1234567890123', 'T1 Product')
    `, [sale.rows[0].id, productId]);
    await pool.query('COMMIT');
  } catch (error) {
    await pool.query('ROLLBACK');
    throw error;
  }

  await pool.query('BEGIN');
  try {
    const badSale = await pool.query(`
      INSERT INTO sales (external_reference, merchant_id, channel, verification_method, status, amount_kobo)
      VALUES ($1, $2, 'in_store', 'pending', 'pending', 1000)
      RETURNING id
    `, [`t1-${suffix}-bad`, merchantId]);
    await pool.query(`
      INSERT INTO sale_lines (sale_id, product_id, quantity, unit_price_kobo, line_total_kobo, gtin_snapshot, name_snapshot)
      VALUES ($1, $2, 1, 900, 900, '1234567890123', 'T1 Product')
    `, [badSale.rows[0].id, productId]);
    await pool.query('COMMIT');
    assert.fail('Mismatched sale line total was accepted');
  } catch (error) {
    await pool.query('ROLLBACK').catch(() => {});
    assert.match(error.message, /line total|Sale/);
  }

  await assert.rejects(
    pool.query(`INSERT INTO ledger_accounts (account_type, owner_user_id, name) VALUES ('shopper', $1, 'T1 invalid duplicate')`, [userId]),
    /ledger_accounts_user_unique|duplicate key/
  );

  await assert.rejects(
    pool.query(`INSERT INTO ledger_accounts (account_type, owner_user_id, owner_merchant_id, name) VALUES ('shopper', $1, $2, $3)`, [userId, merchantId, `T1 Invalid ${suffix}`]),
    /ledger_accounts_owner_exactly_one|violates/
  );

  const launch = await pool.query(`INSERT INTO ledger_accounts (account_type, name) VALUES ('chappi_launch', $1) ON CONFLICT DO NOTHING RETURNING id`, [`T1 Launch ${suffix}`]);
  const shopper = account.rows[0].id;
  const launchId = launch.rows.length ? launch.rows[0].id : (await pool.query(`SELECT id FROM ledger_accounts WHERE name = $1`, [`T1 Launch ${suffix}`])).rows[0].id;

  await pool.query(`
    INSERT INTO ledger_entries_v2 (
      debit_account_id, credit_account_id, amount_kobo, source_type, source_id,
      funder_type, funder_id, expires_at
    ) VALUES ($1, $2, 500, 'opening', $3, 'chappi_launch', 'launch_budget', now() + interval '12 months')
  `, [launchId, shopper, `t1-${suffix}-opening`]);

  const balance = await pool.query(`SELECT point_balance_kobo($1) AS balance`, [userId]);
  assert.equal(Number(balance.rows[0].balance), 500);

  await pool.query(`
    INSERT INTO ledger_entries_v2 (
      debit_account_id, credit_account_id, amount_kobo, source_type, source_id,
      funder_type, funder_id, expires_at
    ) VALUES ($1, $2, 200, 'opening', $3, 'chappi_launch', 'launch_budget', now() - interval '1 second')
  `, [launchId, shopper, `t1-${suffix}-expired`]);

  const unexpired = await pool.query(`SELECT point_balance_kobo($1) AS balance`, [userId]);
  assert.equal(Number(unexpired.rows[0].balance), 500);

  await pool.query(`
    INSERT INTO platform_events (aggregate_type, aggregate_id, event_type, payload)
    VALUES ('sale', $1, 'sale.created', '{}'::jsonb)
  `, [`t1-${suffix}`]);
  const event = await pool.query(`SELECT count(*)::int AS count FROM platform_events WHERE aggregate_id = $1`, [`t1-${suffix}`]);
  assert.equal(event.rows[0].count, 1);
});
