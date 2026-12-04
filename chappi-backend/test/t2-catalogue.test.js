const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;

test('T2 canonical catalogue, duplicate prevention, review SLA and unbarcoded codes', { skip: !databaseUrl, timeout: 30000 }, async t => {
  const pool = new Pool({ connectionString: databaseUrl });
  const suffix = crypto.randomBytes(5).toString('hex');
  t.after(async () => {
    await pool.query("DELETE FROM catalogue_review_items WHERE name LIKE $1", [`T2 %${suffix}%`]);
    await pool.query("DELETE FROM store_offers WHERE product_id IN (SELECT id FROM master_products WHERE name LIKE $1)", [`T2 %${suffix}%`]);
    await pool.query("DELETE FROM master_products WHERE name LIKE $1", [`T2 %${suffix}%`]);
    await pool.end();
  });

  const merchant = await pool.query(`INSERT INTO merchants (name, api_key_hash) VALUES ($1, $2) RETURNING id`, [`T2 Merchant ${suffix}`, `t2-${suffix}`]);
  const merchantId = merchant.rows[0].id;

  const gtin = '4006381333931';
  const product = await pool.query(`
    INSERT INTO master_products (
      gtin, brand, name, size, unit, category, status,
      registry_status, source_type, submitted_by_merchant_id, barcode_verified_at
    ) VALUES ($1, 'T2 Brand', $2, '500g', 'pack', 'Test', 'active',
              'gs1_verified', 'merchant_scan', $3, now())
    RETURNING id
  `, [gtin, `T2 Product ${suffix}`, merchantId]);

  await assert.rejects(
    pool.query(`INSERT INTO master_products (gtin, name, status) VALUES ($1, $2, 'active')`, [gtin, `T2 Duplicate ${suffix}`]),
    /duplicate key|master_products_gtin/
  );

  await assert.rejects(
    pool.query(`INSERT INTO master_products (gtin, name, status) VALUES ($1, $2, 'active')`, ['4006381333932', `T2 Bad GTIN ${suffix}`]),
    /GTIN must contain|master_products_gtin_format|master_products_gtin_check/
  );

  await assert.rejects(
    pool.query(`INSERT INTO master_products (name, status) VALUES ($1, 'active')`, [`T2 Missing Identity ${suffix}`]),
    /master_products_identity|requires GTIN or Chappi code/
  );

  const unbarcodedCode = `T2-LOOSE-${suffix}`.slice(0, 64);
  const unbarcoded = await pool.query(`
    INSERT INTO master_products (
      chappi_code, name, brand, category, status, registry_status, source_type
    ) VALUES ($1, $2, 'T2 Brand', 'Loose goods', 'active', 'chappi_code', 'unbarcoded')
    RETURNING id
  `, [unbarcodedCode, `T2 Loose Rice ${suffix}`]);

  await assert.rejects(
    pool.query(`INSERT INTO master_products (chappi_code, name, status) VALUES ($1, $2, 'active')`, [unbarcodedCode, `T2 Duplicate Code ${suffix}`]),
    /duplicate key/
  );

  const review = await pool.query(`
    INSERT INTO catalogue_review_items (
      merchant_id, gtin, name, brand, size, unit, category, source_type,
      reason, submitted_at
    ) VALUES ($1, '4006381333931', $2, 'T2 Brand', '500g', 'pack', 'Test',
              'merchant_scan', 'Existing barcode needs review', now())
    RETURNING id, review_sla_at
  `, [merchantId, `T2 Review ${suffix}`]);

  assert.ok(review.rows[0].review_sla_at);
  assert.equal(await (async () => {
    const result = await pool.query('SELECT status FROM catalogue_review_items WHERE id = $1', [review.rows[0].id]);
    return result.rows[0].status;
  })(), 'review');

  await pool.query(`UPDATE catalogue_review_items SET review_sla_at = now() - interval '1 second' WHERE id = $1`, [review.rows[0].id]);
  const overdue = await pool.query(`SELECT review_sla_at < now() AS overdue FROM catalogue_review_items WHERE id = $1`, [review.rows[0].id]);
  assert.equal(overdue.rows[0].overdue, true);

  await pool.query(`UPDATE catalogue_review_items SET review_sla_at = now() + interval '24 hours' WHERE id = $1`, [review.rows[0].id]);
  await pool.query(`UPDATE catalogue_review_items SET status = 'approved', master_product_id = $2, reviewed_at = now(), reviewed_by = 'test-operator' WHERE id = $1`, [review.rows[0].id, product.rows[0].id]);

  const resolved = await pool.query('SELECT status, master_product_id FROM catalogue_review_items WHERE id = $1', [review.rows[0].id]);
  assert.equal(resolved.rows[0].status, 'approved');
  assert.equal(Number(resolved.rows[0].master_product_id), Number(product.rows[0].id));

  await pool.query(`DELETE FROM store_offers WHERE merchant_id = $1`, [merchantId]);
  await pool.query(`DELETE FROM catalogue_review_items WHERE merchant_id = $1`, [merchantId]);

  assert.ok(unbarcoded.rows[0].id);
});
