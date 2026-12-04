const crypto = require('node:crypto');
const { Client } = require('pg');
const { digest } = require('./utils');

async function main() {
  const name = process.argv[2]?.trim();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!name || name.length > 100) throw new Error('Provide a merchant name of 1 to 100 characters');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const key = crypto.randomBytes(32).toString('hex');
    const result = await client.query('INSERT INTO merchants (name, api_key_hash) VALUES ($1, $2) RETURNING id', [name, digest(key)]);
    console.log(`Created merchant ${result.rows[0].id}. Store this key securely; it will not be shown again:`);
    console.log(key);
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Merchant creation failed:', error.message);
  process.exitCode = 1;
});
