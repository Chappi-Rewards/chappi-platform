import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as params from '../packages/config/params.js';
import { FEE_PARAMS, ledger } from '../apps/api/src/modules/ledger/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';

describe.skipIf(!enabled)('ledger fees and the merchant fee cap', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const books = ledger();
  const at = new Date('2027-03-15T10:00:00Z');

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

  beforeAll(async () => {
    await inTransaction((c) =>
      books.syncFeeSchedules(c, new Date('2026-12-01T00:00:00Z')),
    );
  });

  afterAll(async () => {
    await pool.end();
  });

  it('keeps one current schedule per line, matching params.ts', async () => {
    for (const [line, price] of Object.entries(FEE_PARAMS)) {
      const schedule = await books.feeSchedule(pool, line, at);
      if ('rateBps' in price)
        expect(schedule, line).toMatchObject({
          rateBps: price.rateBps,
          flatKobo: null,
        });
      else
        expect(schedule, line).toMatchObject({
          flatKobo: price.flatKobo,
          rateBps: null,
        });
    }
    expect(FEE_PARAMS.rewards_fee).toEqual({ rateBps: params.REWARDS_FEE_BPS });
    expect(FEE_PARAMS.verified_buyer_fee).toEqual({
      flatKobo: params.VERIFIED_BUYER_FEE_KOBO,
    });
    await expect(
      books.feeSchedule(pool, 'promoted_listings', at),
    ).rejects.toThrow('No fee schedule');
    // Syncing again with nothing changed opens no new version.
    expect(await inTransaction((c) => books.syncFeeSchedules(c, at))).toEqual(
      [],
    );
  });

  it('opens a new version when a price changes, and earlier fees keep the version they used', async () => {
    const line = 'collections';
    // A day of its own far ahead, so the test can run again on the same database.
    const changedAt = new Date(
      Date.UTC(2100 + Math.floor(Math.random() * 7000), 0, 1),
    );
    const dayBefore = new Date(changedAt.getTime() - 86_400_000);
    const before = await books.feeSchedule(pool, line, dayBefore);
    const changed = await inTransaction((c) =>
      books.syncFeeSchedules(c, changedAt, {
        ...FEE_PARAMS,
        collections: { rateBps: 25 },
      }),
    );
    expect(changed).toEqual([{ line, version: expect.any(Number) }]);
    expect(await books.feeSchedule(pool, line, dayBefore)).toMatchObject({
      version: before.version,
      rateBps: 20,
    });
    expect(
      await books.feeSchedule(
        pool,
        line,
        new Date(changedAt.getTime() + 3_600_000),
      ),
    ).toMatchObject({
      version: changed[0].version,
      rateBps: 25,
    });
    // Put the launch price back from the next day, as params.ts still says.
    const nextDay = new Date(changedAt.getTime() + 86_400_000);
    await inTransaction((c) => books.syncFeeSchedules(c, nextDay));
    expect(
      await books.feeSchedule(
        pool,
        line,
        new Date(nextDay.getTime() + 3_600_000),
      ),
    ).toMatchObject({ rateBps: 20 });
    expect(await books.feeSchedule(pool, line, at)).toMatchObject({
      rateBps: 20,
    });
  });

  it('works out a fee by rate, rounding down, or a flat price', async () => {
    expect(
      await books.feeFor(pool, 'rewards_fee', 1_234_567, at),
    ).toMatchObject({ feeKobo: 6172 });
    expect(await books.feeFor(pool, 'verified_buyer_fee', 0, at)).toMatchObject(
      { feeKobo: 8000 },
    );
    await expect(books.feeFor(pool, 'rewards_fee', -1, at)).rejects.toThrow(
      'whole kobo',
    );
  });

  it('charges fees until they reach exactly 2.5% of the month, then posts the rest to cap rebate', async () => {
    const store = randomUUID();
    // ₦100,000 of Chappi sales: the cap for the month is ₦2,500.
    await inTransaction((c) =>
      books.recordMerchantSales(c, store, 10_000_000, at),
    );
    const charge = (baseKobo: number, key: string) =>
      inTransaction((c) =>
        books.chargeMerchantFee(c, {
          storeId: store,
          line: 'order_commission',
          baseKobo,
          idempotencyKey: key,
          source: { type: 'order', id: randomUUID() },
          at,
        }),
      );
    // 4% of ₦50,000 is ₦2,000: under the cap.
    expect(await charge(5_000_000, `c1:${store}`)).toMatchObject({
      feeKobo: 200_000,
      chargedKobo: 200_000,
      rebatedKobo: 0,
    });
    // 4% of ₦25,000 is ₦1,000: ₦500 reaches the cap, ₦500 is rebated.
    const second = await charge(2_500_000, `c2:${store}`);
    expect(second).toMatchObject({
      feeKobo: 100_000,
      chargedKobo: 50_000,
      rebatedKobo: 50_000,
    });
    // Past the cap, everything is rebated.
    expect(await charge(1_000_000, `c3:${store}`)).toMatchObject({
      chargedKobo: 0,
      rebatedKobo: 40_000,
    });
    expect(await books.merchantMonth(pool, store, at)).toEqual({
      month: '2027-03-01',
      salesKobo: 10_000_000,
      chargedKobo: 250_000,
      rebatedKobo: 90_000,
      capKobo: 250_000,
    });
    expect(
      await books.balance(pool, {
        ownerType: 'merchant',
        ownerId: store,
        purpose: 'merchant_payable',
      }),
    ).toBe(250_000);

    // The entries carry the schedule version, and revenue gets the whole fee.
    const entries = await pool.query(
      `SELECT a.purpose, e.amount_kobo::int AS amount, e.fee_schedule_id IS NOT NULL AS versioned
       FROM ledger.entries e JOIN ledger.accounts a ON a.id = e.account_id
       WHERE e.transaction_id = $1 ORDER BY e.amount_kobo, a.purpose DESC`,
      [second.transactionId],
    );
    expect(entries.rows).toEqual([
      { purpose: 'revenue', amount: -100_000, versioned: true },
      { purpose: 'merchant_payable', amount: 50_000, versioned: true },
      { purpose: 'cap_rebate', amount: 50_000, versioned: true },
    ]);

    // A replay changes nothing: no new entries, no change to the month.
    expect(await charge(2_500_000, `c2:${store}`)).toMatchObject({
      transactionId: second.transactionId,
      replayed: true,
    });
    expect((await books.merchantMonth(pool, store, at)).chargedKobo).toBe(
      250_000,
    );

    // More sales raise the cap again.
    await inTransaction((c) =>
      books.recordMerchantSales(c, store, 4_000_000, at),
    );
    expect(await charge(500_000, `c4:${store}`)).toMatchObject({
      chargedKobo: 20_000,
      rebatedKobo: 0,
    });
  });

  it('starts each Lagos month afresh and refuses nonsense', async () => {
    const store = randomUUID();
    const lastNight = new Date('2027-03-31T23:30:00Z'); // 00:30 on 1 April in Lagos
    await inTransaction((c) =>
      books.recordMerchantSales(c, store, 1_000_000, lastNight),
    );
    expect((await books.merchantMonth(pool, store, lastNight)).month).toBe(
      '2027-04-01',
    );
    expect(await books.merchantMonth(pool, store, at)).toMatchObject({
      salesKobo: 0,
      chargedKobo: 0,
      capKobo: 0,
    });
    await expect(
      inTransaction((c) => books.recordMerchantSales(c, store, 0, at)),
    ).rejects.toThrow('whole kobo');
    // A fee with no sales this month is rebated in full.
    const none = await inTransaction((c) =>
      books.chargeMerchantFee(c, {
        storeId: store,
        line: 'rewards_fee',
        baseKobo: 200_000,
        idempotencyKey: randomUUID(),
        at,
      }),
    );
    expect(none).toMatchObject({
      feeKobo: 1000,
      chargedKobo: 0,
      rebatedKobo: 1000,
    });
    await expect(
      inTransaction((c) =>
        books.chargeMerchantFee(c, {
          storeId: store,
          line: 'rewards_fee',
          baseKobo: 1,
          idempotencyKey: randomUUID(),
          at,
        }),
      ),
    ).rejects.toThrow('rounds to nothing');
  });
});
