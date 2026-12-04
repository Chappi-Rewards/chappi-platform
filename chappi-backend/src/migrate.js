const fs = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('chappi-migrations'))");
    const directory = path.join(__dirname, '..', 'migrations');
    const files = (await fs.readdir(directory)).filter(file => /^\d+.*\.sql$/.test(file)).sort();
    for (const file of files) await client.query(await fs.readFile(path.join(directory, file), 'utf8'));
    await client.query('COMMIT');
    console.log('Database migration applied.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
