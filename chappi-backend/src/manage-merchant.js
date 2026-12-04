const crypto = require('node:crypto');
const { Client } = require('pg');
const { digest } = require('./utils');

async function main() {
  const [action, id] = process.argv.slice(2);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!['rotate', 'deactivate'].includes(action) || !id || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new Error('Usage: manage-merchant <rotate|deactivate> <merchant-id>');
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    if (action === 'rotate') {
      const key = crypto.randomBytes(32).toString('hex');
      const result = await client.query('UPDATE merchants SET api_key_hash = $1 WHERE id = $2 AND active = true RETURNING id', [digest(key), id]);
      if (!result.rows.length) throw new Error('Active merchant not found');
      console.log(`Rotated merchant ${id} key. Store it securely; it will not be shown again:`);
      console.log(key);
    } else {
      const result = await client.query('UPDATE merchants SET active = false WHERE id = $1 AND active = true RETURNING id', [id]);
      if (!result.rows.length) throw new Error('Active merchant not found');
      console.log(`Deactivated merchant ${id}.`);
    }
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Merchant management failed:', error.message);
  process.exitCode = 1;
});
