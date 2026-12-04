const { Client } = require('pg');
const { validateGtin, normalizeChappiCode } = require('./gs1');

async function main() {
  const action = process.argv[2];
  const id = Number(process.argv[3]);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!['approve', 'reject'].includes(action) || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Usage: review-catalogue <approve|reject> <review-id>');
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    const review = await client.query('SELECT * FROM catalogue_review_items WHERE id = $1 FOR UPDATE', [id]);
    if (!review.rows[0]) throw new Error('Catalogue review item not found');
    if (review.rows[0].status !== 'review') throw new Error('Catalogue review item is already resolved');
    if (action === 'approve' && review.rows[0].review_sla_at && new Date(review.rows[0].review_sla_at) < new Date()) {
      throw new Error('Catalogue review SLA has expired; re-submit the item');
    }

    if (action === 'reject') {
      await client.query(
        "UPDATE catalogue_review_items SET status = 'rejected', reviewed_at = now(), reviewed_by = 'trusted-operator' WHERE id = $1",
        [id]
      );
    } else {
      const item = review.rows[0];
      if (item.gtin) {
        const validation = validateGtin(item.gtin);
        if (!validation.valid) throw new Error(validation.reason);
      }
      const normalizedCode = normalizeChappiCode(item.chappi_code);
      if (!item.gtin && !normalizedCode) throw new Error('An approved item requires GTIN or Chappi code');

      let product;
      if (item.gtin) {
        product = await client.query(`
          INSERT INTO master_products (
            gtin, brand, name, size, unit, category, photos,
            status, registry_status, source_type, submitted_by_merchant_id, reviewed_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb,
                    'active', 'gs1_verified', 'merchant_scan', $8, now())
          ON CONFLICT (gtin) DO UPDATE SET
            brand = COALESCE(EXCLUDED.brand, master_products.brand),
            name = EXCLUDED.name,
            size = COALESCE(EXCLUDED.size, master_products.size),
            unit = COALESCE(EXCLUDED.unit, master_products.unit),
            category = COALESCE(EXCLUDED.category, master_products.category),
            photos = EXCLUDED.photos,
            status = 'active', registry_status = 'gs1_verified', updated_at = now()
          RETURNING id
        `, [item.gtin, item.brand, item.name, item.size, item.unit, item.category,
          JSON.stringify(item.photos || []), item.merchant_id]);
      } else {
        product = await client.query(`
          INSERT INTO master_products (
            chappi_code, brand, name, size, unit, category, photos,
            status, registry_status, source_type, submitted_by_merchant_id, reviewed_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb,
                    'active', 'chappi_code', 'unbarcoded', $8, now())
          ON CONFLICT (chappi_code) DO UPDATE SET
            brand = COALESCE(EXCLUDED.brand, master_products.brand),
            name = EXCLUDED.name,
            size = COALESCE(EXCLUDED.size, master_products.size),
            unit = COALESCE(EXCLUDED.unit, master_products.unit),
            category = COALESCE(EXCLUDED.category, master_products.category),
            photos = EXCLUDED.photos,
            status = 'active', updated_at = now()
          RETURNING id
        `, [normalizedCode, item.brand, item.name, item.size, item.unit, item.category,
          JSON.stringify(item.photos || []), item.merchant_id]);
      }
      await client.query(
        "UPDATE catalogue_review_items SET status = 'approved', reviewed_at = now(), reviewed_by = 'trusted-operator', master_product_id = $1 WHERE id = $2",
        [product.rows[0].id, id]
      );
    }
    await client.query('COMMIT');
    console.log(`Catalogue review ${id} ${action === 'approve' ? 'approved' : 'rejected'}.`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Catalogue review failed:', error.message);
  process.exitCode = 1;
});
