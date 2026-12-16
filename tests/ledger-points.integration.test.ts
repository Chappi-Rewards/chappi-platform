import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import {
  ledger,
  ledgerModule,
  type Funder,
} from '../apps/api/src/modules/ledger/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 61),
  lookup: Buffer.alloc(32, 62),
  token: Buffer.alloc(32, 63),
};

describe.skipIf(!enabled)('points in the ledger', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const books = ledger();
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;
  const earned = new Date('2027-01-10T09:00:00Z');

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
  const issue = (
    shopperId: string,
    points: number,
    funder: Funder,
    at = earned,
    key = randomUUID(),
  ) =>
    inTransaction((c) =>
      books.issuePoints(c, {
        shopperId,
        points,
        funder,
        idempotencyKey: key,
        at,
        source: { type: 'sale', id: randomUUID() },
      }),
    );
  const spend = (
    shopperId: string,
    points: number,
    storeId: string,
    key = randomUUID(),
  ) =>
    inTransaction((c) =>
      books.spendPoints(c, {
        shopperId,
        points,
        idempotencyKey: key,
        to: {
          ownerType: 'merchant',
          ownerId: storeId,
          purpose: 'merchant_payable',
        },
        source: { type: 'sale', id: randomUUID() },
      }),
    );

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(
      appModule([users.module, ledgerModule(books, pool)]),
      { logger: false },
    );
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('issues points as a lot that matches its funded ledger credit, expiring in 12 months', async () => {
    const shopper = randomUUID();
    const store = randomUUID();
    const issued = await issue(shopper, 150, { type: 'merchant', id: store });
    const lot = await pool.query(
      `SELECT points_initial::int AS points, funder_type, funder_id, earned_at, expires_at FROM ledger.point_lots WHERE source_transaction_id = $1`,
      [issued.transactionId],
    );
    expect(lot.rows[0]).toMatchObject({
      points: 150,
      funder_type: 'merchant',
      funder_id: store,
    });
    expect(lot.rows[0].expires_at.toISOString()).toBe(
      '2028-01-10T09:00:00.000Z',
    );
    expect(
      await books.balance(pool, {
        ownerType: 'merchant',
        ownerId: store,
        purpose: 'merchant_payable',
      }),
    ).toBe(15_000);
    expect(
      await books.balance(pool, {
        ownerType: 'shopper',
        ownerId: shopper,
        purpose: 'points_merchant_funded',
      }),
    ).toBe(-15_000);
    expect(await books.pointsOf(pool, shopper, earned)).toBe(150);
    // A replay issues nothing more.
    const key = randomUUID();
    await issue(shopper, 10, { type: 'chappi_launch' }, earned, key);
    expect(
      (await issue(shopper, 10, { type: 'chappi_launch' }, earned, key))
        .replayed,
    ).toBe(true);
    expect(await books.pointsOf(pool, shopper, earned)).toBe(160);
    await expect(
      issue(shopper, 1.5, { type: 'chappi_launch' }),
    ).rejects.toThrow('whole points');
    await expect(
      issue(shopper, 5, { type: 'brand' } as Funder),
    ).rejects.toThrow('needs its ID');
  });

  it('spends the soonest-expiring points first, one debit per funder, and refuses an overspend', async () => {
    const shopper = randomUUID();
    const store = randomUUID();
    const brand = randomUUID();
    await issue(
      shopper,
      100,
      { type: 'brand', id: brand },
      new Date('2027-02-01T00:00:00Z'),
    );
    await issue(
      shopper,
      50,
      { type: 'merchant', id: store },
      new Date('2027-01-01T00:00:00Z'),
    );
    const shop = randomUUID();
    const spent = await spend(shopper, 80, shop);
    expect(spent.lots.map((l) => [l.funderType, l.points])).toEqual([
      ['merchant', 50],
      ['brand', 30],
    ]);
    expect(
      await books.balance(pool, {
        ownerType: 'merchant',
        ownerId: shop,
        purpose: 'merchant_payable',
      }),
    ).toBe(-8000);
    expect(await books.pointsOf(pool, shopper, earned)).toBe(70);
    await expect(spend(shopper, 71, shop)).rejects.toThrow(
      'insufficient points',
    );
    expect(await books.pointsOf(pool, shopper, earned)).toBe(70);
    const key = randomUUID();
    await spend(shopper, 10, shop, key);
    expect((await spend(shopper, 10, shop, key)).replayed).toBe(true);
    expect(await books.pointsOf(pool, shopper, earned)).toBe(60);
    await expect(spend(shopper, 0, shop)).rejects.toThrow('whole points');
  });

  it('lets two spends race for the same points and never overspends', async () => {
    const shopper = randomUUID();
    await issue(shopper, 100, { type: 'chappi_launch' });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => spend(shopper, 30, randomUUID())),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await books.pointsOf(pool, shopper, earned)).toBe(10);
  });

  it('expires points back to whoever funded them', async () => {
    const shopper = randomUUID();
    const brand = randomUUID();
    await issue(
      shopper,
      40,
      { type: 'brand', id: brand },
      new Date('2025-01-01T00:00:00Z'),
    );
    const wallet = {
      ownerType: 'brand',
      ownerId: brand,
      purpose: 'brand_wallet',
    } as const;
    expect(await books.balance(pool, wallet)).toBe(4000);
    const expired = await inTransaction((c) =>
      books.expirePoints(c, new Date('2026-01-02T00:00:00Z')),
    );
    expect(expired).toBeGreaterThanOrEqual(1);
    expect(await books.balance(pool, wallet)).toBe(0);
    expect(
      await books.pointsOf(pool, shopper, new Date('2026-01-02T00:00:00Z')),
    ).toBe(0);
  });

  it('checks points outstanding against funded cash, and raises a gap', async () => {
    const outstanding = await books.pointsOutstanding(pool);
    const even = await inTransaction((c) =>
      books.checkPointsGap(c, outstanding),
    );
    expect(even).toMatchObject({
      outstandingKobo: outstanding,
      fundedCashKobo: outstanding,
      gapKobo: 0,
    });
    const short = await inTransaction((c) =>
      books.checkPointsGap(c, outstanding - 500),
    );
    expect(short.gapKobo).toBe(-500);
    const events = await pool.query(
      `SELECT event_type, payload FROM ledger.outbox WHERE aggregate_id = ANY($1) ORDER BY id`,
      [[even.checkId, short.checkId]],
    );
    expect(events.rows).toEqual([
      {
        event_type: 'ledger.points_gap',
        payload: {
          checkId: short.checkId,
          gapKobo: -500,
          outstandingKobo: outstanding,
          fundedCashKobo: outstanding - 500,
        },
      },
    ]);
  });

  it('shows the signed-in shopper their points and their naira value', async () => {
    const shopper = await pool.query<{ id: string }>(
      `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, $2) RETURNING id`,
      [Buffer.from(randomUUID()), Buffer.from([1])],
    );
    const id = shopper.rows[0].id;
    await issue(id, 245, { type: 'chappi_launch' }, new Date());
    const token = users.authenticator['tokens'].issue(id, ['shopper']).token;
    const response = await fetch(`${base}/v1/me/points`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await response.json()).toEqual({ points: 245, valueKobo: 24_500 });
    const staff = users.authenticator['tokens'].issue(
      id,
      ['merchant_staff'],
      randomUUID(),
    ).token;
    expect(
      (
        await fetch(`${base}/v1/me/points`, {
          headers: { authorization: `Bearer ${staff}` },
        })
      ).status,
    ).toBe(403);
  });

  it("lists the shopper's points activity, newest first, with the store on the other side", async () => {
    const shopperId = randomUUID();
    const storeId = randomUUID();
    await issue(
      shopperId,
      40,
      { type: 'merchant', id: storeId },
      new Date('2026-11-01T09:00:00Z'),
    );
    await issue(
      shopperId,
      15,
      { type: 'brand', id: randomUUID() },
      new Date('2026-11-02T09:00:00Z'),
    );
    await spend(shopperId, 25, storeId);
    const token = users.authenticator['tokens'].issue(shopperId, [
      'shopper',
    ]).token;
    const read = async (query = '') =>
      (await (
        await fetch(`${base}/v1/me/points/history${query}`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json()) as {
        items: {
          points: number;
          kind: string;
          description: string;
          storeId: string | null;
        }[];
        nextCursor: string | null;
      };
    const all = await read();
    expect(all.items.map((i) => [i.kind, i.points])).toEqual([
      ['redemption', -25],
      ['campaign_reward', 15],
      ['sale_rewards', 40],
    ]);
    expect(all.items[0]).toMatchObject({
      description: 'Points spent at a shop',
      storeId,
    });
    expect(all.items[2]).toMatchObject({
      description: 'Points earned on a purchase',
      storeId,
    });
    expect(all.items[1].storeId).toBeNull();
    const first = await read('?limit=2');
    expect(first.items).toHaveLength(2);
    expect(
      (await read(`?limit=2&cursor=${first.nextCursor}`)).items.map(
        (i) => i.kind,
      ),
    ).toEqual(['sale_rewards']);
  });
});
