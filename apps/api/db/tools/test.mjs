// Builds a throwaway database, applies every migration twice (the second run must apply nothing),
// runs every check in ../tests/invariants.sql, runs the simultaneous-spend test, then drops the database.
// Works on Windows, macOS and Linux.
// Usage: ADMIN_URL=postgres://user:pass@host:port/postgres node test.mjs
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from './migrate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const adminUrl = process.env.ADMIN_URL;
if (!adminUrl) { console.error('set ADMIN_URL to a role that can create databases'); process.exit(2); }

const dbName = `chappi_test_${process.pid}_${Date.now()}`;
const dbUrl = (() => { const u = new URL(adminUrl); u.pathname = `/${dbName}`; return u.toString(); })();

async function admin(sql) {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try { await c.query(sql); } finally { await c.end(); }
}

async function runInvariants() {
  const raw = await readFile(path.join(here, '..', 'tests', 'invariants.sql'), 'utf8');
  const sql = raw.split('\n').filter((l) => !l.trim().startsWith('\\')).join('\n'); // drop psql meta-commands
  const c = new pg.Client({ connectionString: dbUrl });
  const results = [];
  c.on('notice', (n) => { if (/^(PASS|FAIL)/.test(n.message)) results.push(n.message); });
  await c.connect();
  try {
    await c.query(sql);
  } catch (err) {
    results.push(`FAIL  ${err.message}`);
    try { await c.query('rollback'); } catch {}
  } finally {
    await c.end();
  }
  return results;
}

async function runConcurrency() {
  const S = '11111111-1111-7111-8111-111111111111';
  const M = '22222222-2222-7222-8222-222222222222';
  const setup = new pg.Client({ connectionString: dbUrl });
  await setup.connect();
  await setup.query(`
    insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values
      ('shopper', '${S}', 'points_launch_funded', 'credit'), ('merchant', '${M}', 'merchant_payable', 'credit');
    do $$
    declare t uuid; pts uuid; budget uuid;
    begin
      select id into pts from ledger.accounts where owner_id = '${S}';
      select id into budget from ledger.accounts where purpose = 'launch_budget';
      insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('migration', 'seed-100', now()) returning id into t;
      insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, budget, 10000), (t, pts, -10000);
      insert into ledger.point_lots (shopper_user_id, account_id, funder_type, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
        values ('${S}', pts, 'chappi_launch', t, 100, 100, now(), now() + interval '12 months');
    end $$;`);
  await setup.end();

  const spend = async () => {
    const c = new pg.Client({ connectionString: dbUrl });
    await c.connect();
    c.on('notice', () => {});
    try {
      await c.query(`do $$
        declare t uuid; pts uuid; merch uuid;
        begin
          select id into pts from ledger.accounts where owner_id = '${S}';
          select id into merch from ledger.accounts where owner_id = '${M}';
          insert into ledger.transactions (kind, idempotency_key, occurred_at)
            values ('redemption', 'spend-${randomUUID()}', now()) returning id into t;
          perform ledger.spend_points('${S}', 10, t);
          perform pg_sleep(0.2);
          insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, pts, 1000), (t, merch, -1000);
        end $$;`);
      return true;
    } catch { return false; } finally { await c.end(); }
  };
  const outcomes = await Promise.all(Array.from({ length: 20 }, spend));
  const ok = outcomes.filter(Boolean).length;

  const check = new pg.Client({ connectionString: dbUrl });
  await check.connect();
  const { rows: [r] } = await check.query(`
    select (select points_remaining from ledger.point_lots)::int as remaining,
           (select coalesce(sum(points), 0) from ledger.point_lot_consumptions)::int as consumed,
           (select balance_kobo from ledger.balances b join ledger.accounts a on a.id = b.account_id where a.owner_id = '${S}')::int as balance`);
  await check.end();
  const pass = ok === 10 && r.remaining === 0 && r.consumed === 100 && r.balance === 0;
  return `${pass ? 'PASS' : 'FAIL'}  points: 20 simultaneous spends of 10 against 100 points; ${ok} succeeded, ${20 - ok} refused, ${r.remaining} left, ${r.consumed} consumed`;
}

let failed = false;
await admin(`create database ${dbName}`);
try {
  await migrate(dbUrl, { quiet: true });
  const second = await migrate(dbUrl, { quiet: true });
  console.log(`${second === 0 ? 'PASS' : 'FAIL'}  migrations: a second run applies nothing`);
  if (second !== 0) failed = true;

  const results = await runInvariants();
  for (const line of results) console.log(line);
  if (results.some((l) => l.startsWith('FAIL')) || !results.length) failed = true;

  const conc = await runConcurrency();
  console.log(conc);
  if (conc.startsWith('FAIL')) failed = true;

  const passes = results.filter((l) => l.startsWith('PASS')).length;
  console.log(failed ? '\nSOME CHECKS FAILED' : `\nall ${passes + 2} checks passed`);
} catch (err) {
  console.error(`FAIL  ${err.message}`);
  failed = true;
} finally {
  await admin(`drop database if exists ${dbName} with (force)`);
}
process.exit(failed ? 1 : 0);
