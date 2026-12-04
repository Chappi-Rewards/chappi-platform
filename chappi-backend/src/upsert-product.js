const { Client } = require('pg');
const { validateGtin, normalizeChappiCode, normalizeProductName } = require('./gs1');

async function main() {
  const args = process.argv.slice(2);
  const name = args.find(argument => !argument.startsWith('--'))?.trim();
  const gtin = args.find(argument => argument.startsWith('--gtin='))?.slice('--gtin='.length).trim();
  const brand = args.find(argument => argument.startsWith('--brand='))?.slice('--brand='.length).trim();
  const size = args.find(argument => argument.startsWith('--size='))?.slice('--size='.length).trim();
  const unit = args.find(argument => argument.startsWith('--unit='))?.slice('--unit='.length).trim();
  const category = args.find(argument => argument.startsWith('--category='))?.slice('--category='.length).trim();

  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const normalizedName = normalizeProductName(name);
  if (!normalizedName) throw new Error('Provide a product name of 2 to 160 characters');
  const chappiCode = normalizeChappiCode(args.find(argument => argument.startsWith('--chappi-code='))?.slice('--chappi-code='.length));
  if (!gtin && !chappiCode) throw new Error('Provide --gtin=<barcode> or use --chappi-code=<code> for an unbarcoded product');

  if (gtin) {
    const validation = validateGtin(gtin);
    if (!validation.valid) throw new Error(validation.reason);
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    let result;
    if (gtin) {
      result = await client.query(`
        INSERT INTO master_products (gtin, brand, name, size, unit, category, status, registry_status, source_type)
        VALUES ($1, $2, $3, $4, $5, $6, 'active', 'gs1_verified', 'operator')
        ON CONFLICT (gtin) DO UPDATE SET
          brand = COALESCE(EXCLUDED.brand, master_products.brand),
          name = EXCLUDED.name,
          size = COALESCE(EXCLUDED.size, master_products.size),
          unit = COALESCE(EXCLUDED.unit, master_products.unit),
          category = COALESCE(EXCLUDED.category, master_products.category),
          status = 'active', registry_status = 'gs1_verified', updated_at = now()
        RETURNING id
      `, [gtin, brand || null, normalizedName, size || null, unit || null, category || null]);
    } else {
      result = await client.query(`
        INSERT INTO master_products (chappi_code, brand, name, size, unit, category, status, registry_status, source_type)
        VALUES ($1, $2, $3, $4, $5, $6, 'active', 'chappi_code', 'unbarcoded')
        ON CONFLICT (chappi_code) DO UPDATE SET
          brand = COALESCE(EXCLUDED.brand, master_products.brand),
          name = EXCLUDED.name,
          size = COALESCE(EXCLUDED.size, master_products.size),
          unit = COALESCE(EXCLUDED.unit, master_products.unit),
          category = COALESCE(EXCLUDED.category, master_products.category),
          status = 'active', updated_at = now()
        RETURNING id
      `, [chappiCode, brand || null, normalizedName, size || null, unit || null, category || null]);
    }
    console.log(`Master product ${result.rows[0].id} saved.`);
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Master product update failed:', error.message);
  process.exitCode = 1;
});
