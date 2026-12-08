import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ledger,
  type AccountRef,
  type Posting,
} from '../apps/api/src/modules/ledger/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';

// A small seeded generator, so a failing property run can be repeated exactly.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe.skipIf(!enabled)('ledger postings', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const books = ledger();

  const inTransaction = async <T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };

  const store = () =>
    ({
      ownerType: 'merchant',
      ownerId: randomUUID(),
      purpose: 'merchant_payable',
    }) as AccountRef;
  const brand = () =>
    ({
      ownerType: 'brand',
      ownerId: randomUUID(),
      purpose: 'brand_wallet',
    }) as AccountRef;
  const cash: AccountRef = { ownerType: 'partner', purpose: 'cash_at_partner' };
  const rewardsRevenue: AccountRef = {
    ownerType: 'chappi',
    purpose: 'revenue',
    revenueLine: 'rewards_fee',
  };
  const posting = (
    key: string,
    entries: Posting['entries'],
    extra: Partial<Posting> = {},
  ): Posting => ({
    kind: 'adjustment',
    idempotencyKey: key,
    entries,
    ...extra,
  });

  afterAll(async () => {
    await pool.end();
  });

  it('posts a balanced transaction, keeps balances, and tells other modules', async () => {
    const wallet = brand();
    const key = `fund:${randomUUID()}`;
    const sourceId = randomUUID();
    const posted = await inTransaction((c) =>
      books.post(
        c,
        posting(
          key,
          [
            { account: cash, amountKobo: 500_000 },
            { account: wallet, amountKobo: -500_000 },
          ],
          {
            kind: 'wallet_funding',
            source: { type: 'brand_deposit', id: sourceId },
            memo: 'Brand deposit',
          },
        ),
      ),
    );
    expect(posted.replayed).toBe(false);
    expect(await books.balance(pool, wallet)).toBe(-500_000);
    const entries = await books.entriesBySource(
      pool,
      'brand_deposit',
      sourceId,
    );
    expect(entries.map((e) => e.amountKobo).sort((a, b) => a - b)).toEqual([
      -500_000, 500_000,
    ]);
    expect(
      entries.every(
        (e) =>
          e.transactionId === posted.transactionId &&
          e.kind === 'wallet_funding',
      ),
    ).toBe(true);
    const event = await pool.query(
      `SELECT event_type, payload FROM ledger.outbox WHERE aggregate_id = $1`,
      [posted.transactionId],
    );
    expect(event.rows).toEqual([
      {
        event_type: 'ledger.transaction_posted',
        payload: {
          transactionId: posted.transactionId,
          kind: 'wallet_funding',
          sourceType: 'brand_deposit',
          sourceId,
        },
      },
    ]);
  });

  it('returns the first result for a repeated idempotency key and writes nothing new', async () => {
    const wallet = brand();
    const key = `fund:${randomUUID()}`;
    const entries = [
      { account: cash, amountKobo: 1000 },
      { account: wallet, amountKobo: -1000 },
    ];
    const first = await inTransaction((c) =>
      books.post(c, posting(key, entries)),
    );
    const again = await inTransaction((c) =>
      books.post(c, posting(key, entries)),
    );
    expect(again).toEqual({
      transactionId: first.transactionId,
      replayed: true,
    });
    expect(await books.balance(pool, wallet)).toBe(-1000);
    const count = await pool.query(
      `SELECT count(*)::int AS n FROM ledger.entries WHERE transaction_id = $1`,
      [first.transactionId],
    );
    expect(count.rows[0].n).toBe(2);
    // The same key for a different posting is a mistake, not a replay.
    await expect(
      inTransaction((c) =>
        books.post(
          c,
          posting(key, [
            { account: cash, amountKobo: 2000 },
            { account: wallet, amountKobo: -2000 },
          ]),
        ),
      ),
    ).rejects.toThrow('already used for a different posting');
  });

  it('refuses unbalanced, fractional, single-entry and badly addressed postings before writing', async () => {
    const wallet = brand();
    const attempt = (entries: Posting['entries']) =>
      inTransaction((c) => books.post(c, posting(randomUUID(), entries)));
    await expect(
      attempt([
        { account: cash, amountKobo: 100 },
        { account: wallet, amountKobo: -99 },
      ]),
    ).rejects.toThrow('unbalanced');
    await expect(
      attempt([
        { account: cash, amountKobo: 1.5 },
        { account: wallet, amountKobo: -1.5 },
      ]),
    ).rejects.toThrow('whole kobo');
    await expect(
      attempt([
        { account: cash, amountKobo: 0 },
        { account: wallet, amountKobo: 0 },
      ]),
    ).rejects.toThrow('whole kobo');
    await expect(attempt([{ account: cash, amountKobo: 100 }])).rejects.toThrow(
      'at least two',
    );
    await expect(
      attempt([
        { account: cash, amountKobo: 100 },
        {
          account: { ownerType: 'brand', purpose: 'brand_wallet' },
          amountKobo: -100,
        },
      ]),
    ).rejects.toThrow('needs an owner');
    await expect(
      attempt([
        { account: cash, amountKobo: 100 },
        {
          account: { ownerType: 'chappi', purpose: 'revenue' },
          amountKobo: -100,
        },
      ]),
    ).rejects.toThrow('revenue line');
    await expect(
      attempt([
        { account: cash, amountKobo: 100 },
        {
          account: {
            ownerType: 'chappi',
            ownerId: randomUUID(),
            purpose: 'cap_rebate',
          },
          amountKobo: -100,
        },
      ]),
    ).rejects.toThrow('no owner');
    await expect(
      inTransaction((c) =>
        books.post(
          c,
          posting('', [
            { account: cash, amountKobo: 1 },
            { account: wallet, amountKobo: -1 },
          ]),
        ),
      ),
    ).rejects.toThrow('idempotency key');
    expect(await books.balance(pool, wallet)).toBe(0);
  });

  it('reverses a transaction once, exactly, citing the original', async () => {
    const payable = store();
    const original = await inTransaction((c) =>
      books.post(
        c,
        posting(
          randomUUID(),
          [
            { account: rewardsRevenue, amountKobo: -300 },
            { account: payable, amountKobo: 300 },
          ],
          { kind: 'fee' },
        ),
      ),
    );
    const reversal = await inTransaction((c) =>
      books.reverse(c, {
        transactionId: original.transactionId,
        reason: 'Charged twice',
        idempotencyKey: `rev:${original.transactionId}`,
      }),
    );
    expect(await books.balance(pool, payable)).toBe(0);
    const row = await pool.query(
      `SELECT kind, reverses_id, memo FROM ledger.transactions WHERE id = $1`,
      [reversal.transactionId],
    );
    expect(row.rows[0]).toEqual({
      kind: 'reversal',
      reverses_id: original.transactionId,
      memo: 'Charged twice',
    });
    const again = await inTransaction((c) =>
      books.reverse(c, {
        transactionId: original.transactionId,
        reason: 'Charged twice',
        idempotencyKey: `rev:${original.transactionId}`,
      }),
    );
    expect(again).toEqual({
      transactionId: reversal.transactionId,
      replayed: true,
    });
    await expect(
      inTransaction((c) =>
        books.reverse(c, {
          transactionId: original.transactionId,
          reason: 'Again',
          idempotencyKey: randomUUID(),
        }),
      ),
    ).rejects.toThrow('already reversed');
    await expect(
      inTransaction((c) =>
        books.reverse(c, {
          transactionId: randomUUID(),
          reason: 'x',
          idempotencyKey: randomUUID(),
        }),
      ),
    ).rejects.toThrow('No ledger transaction');
    await expect(
      inTransaction((c) =>
        books.reverse(c, {
          transactionId: original.transactionId,
          reason: ' ',
          idempotencyKey: randomUUID(),
        }),
      ),
    ).rejects.toThrow('reason');
  });

  it('keeps every trial balance at zero over 10,000 random postings', async () => {
    const next = random(20261208);
    const parties: AccountRef[] = [
      cash,
      { ownerType: 'partner', purpose: 'partner_float' },
      { ownerType: 'chappi', purpose: 'clearing' },
      rewardsRevenue,
      ...Array.from({ length: 6 }, store),
      ...Array.from({ length: 4 }, brand),
    ];
    const run = randomUUID();
    const before = await books.trialBalance(pool);
    for (let batch = 0; batch < 100; batch++) {
      await inTransaction(async (client) => {
        for (let i = 0; i < 100; i++) {
          const legs = 2 + Math.floor(next() * 4);
          const entries: Posting['entries'] = [];
          let total = 0;
          for (let leg = 0; leg < legs - 1; leg++) {
            let amount = Math.floor(next() * 2_000_000) - 1_000_000;
            if (amount === 0) amount = 1;
            total += amount;
            entries.push({
              account: parties[Math.floor(next() * parties.length)],
              amountKobo: amount,
            });
          }
          // A last leg must not be zero: nudge the first leg when the others cancel out.
          if (total === 0) {
            entries[0] = {
              ...entries[0],
              amountKobo: entries[0].amountKobo + 1,
            };
            total = 1;
          }
          entries.push({
            account: parties[Math.floor(next() * parties.length)],
            amountKobo: -total,
          });
          await books.post(
            client,
            posting(`prop:${run}:${batch}:${i}`, entries),
          );
        }
      });
    }
    const after = await books.trialBalance(pool);
    expect(after.totalKobo).toBe(0);
    expect(after.transactions - before.transactions).toBe(10_000);
    const unbalanced = await pool.query(
      `SELECT count(*)::int AS n FROM (SELECT transaction_id FROM ledger.entries GROUP BY transaction_id HAVING sum(amount_kobo) <> 0) t`,
    );
    expect(unbalanced.rows[0].n).toBe(0);
    const drift = await pool.query(
      `SELECT count(*)::int AS n FROM ledger.balances b
       JOIN (SELECT account_id, sum(amount_kobo) AS total FROM ledger.entries GROUP BY account_id) e USING (account_id)
       WHERE b.balance_kobo <> e.total`,
    );
    expect(drift.rows[0].n).toBe(0);
  }, 300_000);
});
