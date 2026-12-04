// Applies every migration in ../migrations in order, once, each in its own transaction.
// Stops if a migration that was already applied has been changed: write a new one instead.
// Works on Windows, macOS and Linux. Usage: DATABASE_URL=postgres://... node migrate.mjs
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');

export async function migrate(databaseUrl, { quiet = false } = {}) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  client.on('notice', () => {});
  try {
    await client.query(`create schema if not exists platform;
      create table if not exists platform.schema_migrations (
        filename text primary key, checksum text not null, applied_at timestamptz not null default now())`);
    const files = (await readdir(migrationsDir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
    const expected = files.map((_, i) => String(i + 1).padStart(4, '0'));
    const found = files.map((f) => f.slice(0, 4));
    if (expected.join() !== found.join()) {
      throw new Error(`migrations must be numbered 0001 upwards with no gaps; found ${found.join(', ')}`);
    }
    let applied = 0;
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      const sum = createHash('sha256').update(sql).digest('hex');
      const { rows } = await client.query('select checksum from platform.schema_migrations where filename = $1', [file]);
      if (rows.length) {
        if (rows[0].checksum !== sum) throw new Error(`STOP: ${file} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      if (!quiet) console.log(`applying ${file}`);
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into platform.schema_migrations (filename, checksum) values ($1, $2)', [file, sum]);
        await client.query('commit');
        applied += 1;
      } catch (err) {
        await client.query('rollback');
        throw new Error(`${file} failed: ${err.message}`);
      }
    }
    if (!quiet) console.log(applied ? `applied ${applied} migration(s); database is up to date` : 'database is up to date');
    return applied;
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('set DATABASE_URL'); process.exit(2); }
  migrate(url).catch((err) => { console.error(err.message); process.exit(1); });
}
