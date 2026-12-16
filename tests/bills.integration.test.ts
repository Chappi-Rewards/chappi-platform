import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  bills,
  FakeBillsPartner,
} from '../apps/api/src/modules/bills/index.js';
import {
  FakeSendCode,
  FieldCipher,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 171),
  lookup: Buffer.alloc(32, 172),
  token: Buffer.alloc(32, 173),
};

type Purchase = {
  id: string;
  status: string;
  pointsUsed: number;
  token: string | null;
  customerId: string;
};
type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('bills and airtime', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const partner = new FakeBillsPartner();
  const stores = new Map<string, string>();
  const made = bills({
    pool,
    partner,
    cipher: new FieldCipher(keys),
    approve: (db, userId, approval) =>
      users.account.approveSpending(
        db,
        userId,
        approval as Parameters<typeof users.account.approveSpending>[2],
      ),
    storeOf: async (caller) => stores.get(caller.id) ?? null,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    ledger: books,
  });
  const tokens = users.authenticator['tokens'];
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (
    method: string,
    path: string,
    token: string,
    body?: unknown,
    key = randomUUID(),
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
    if (method !== 'GET') headers['idempotency-key'] = key;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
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
  // A shopper with points and a PIN.
  const shopperWith = async (points: number) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO identity.users (id, phone_hash, phone_enc) VALUES ($1, $2, '\\x01')`,
      [id, Buffer.from(randomUUID())],
    );
    await inTransaction((c) =>
      books.issuePoints(c, {
        shopperId: id,
        points,
        funder: { type: 'chappi_engagement' },
        idempotencyKey: `bills-test:${id}`,
      }),
    );
    const token = tokens.issue(id, ['shopper']).token;
    await call('PUT', '/v1/me/transaction-pin', token, { pin: '1357' });
    return { id, token };
  };
  const buy = (token: string, extra: Record<string, unknown>) =>
    call('POST', '/v1/bill-purchases', token, {
      clientPurchaseId: `bill-${randomUUID()}`,
      billerId: 'mtn-airtime',
      customerId: '+2348065514410',
      amountKobo: 50_000,
      payWith: 'points',
      approval: { method: 'pin', pin: '1357' },
      ...extra,
    });

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, made.module]), {
      logger: false,
    });
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    await redis.del(
      `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`,
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('lists billers by kind', async () => {
    const { token } = await shopperWith(10);
    const found = (
      await call('GET', '/v1/bills/billers?kind=electricity', token)
    ).body.items as { kind: string }[];
    expect(found.length).toBe(3);
    expect(found.every((b) => b.kind === 'electricity')).toBe(true);
  });

  it('buys airtime with points approved by the PIN, once per app purchase ID, with Chappi taking 1%', async () => {
    const { id, token } = await shopperWith(2_000);
    const clientPurchaseId = `bill-${randomUUID()}`;
    const first = await buy(token, { clientPurchaseId });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      status: 'successful',
      pointsUsed: 500,
      customerId: '+2348065514410',
      payWith: 'points',
    });
    const again = await buy(token, { clientPurchaseId });
    expect(again).toMatchObject({ status: 200, body: { id: first.body.id } });
    expect(await books.pointsOf(pool, id)).toBe(1_500);
    const fee = await pool.query<{ amount: string }>(
      `SELECT -e.amount_kobo AS amount FROM ledger.entries e JOIN ledger.transactions t ON t.id = e.transaction_id
       JOIN ledger.accounts a ON a.id = e.account_id WHERE t.idempotency_key = $1 AND a.purpose = 'revenue'`,
      [`bill-commission:${first.body.id}`],
    );
    expect(Number(fee.rows[0].amount)).toBe(500);
    const mine = (await call('GET', '/v1/bill-purchases', token)).body
      .items as Purchase[];
    expect(mine.map((p) => p.id)).toEqual([first.body.id]);
  });

  it('spends nothing when the aggregator fails, and refuses a wrong PIN or too few points', async () => {
    const { id, token } = await shopperWith(800);
    const failed = await buy(token, { customerId: '+2348060000000' });
    expect(failed.body).toMatchObject({ status: 'refunded', pointsUsed: 0 });
    expect(await books.pointsOf(pool, id)).toBe(800);
    expect(
      (await buy(token, { approval: { method: 'pin', pin: '0000' } })).status,
    ).toBe(400);
    expect((await buy(token, { amountKobo: 100_000 })).body.error).toBe(
      'not_enough_points',
    );
    expect((await buy(token, { amountKobo: 50_050 })).body.error).toBe(
      'invalid_amount',
    );
    expect((await buy(token, { customerId: '0806' })).body.error).toBe(
      'invalid_customer',
    );
  });

  it('gives an electricity token, and lets a store pay from its payout', async () => {
    const { token } = await shopperWith(5_000);
    const power = await buy(token, {
      billerId: 'aedc',
      customerId: '45123456789',
      amountKobo: 200_000,
    });
    expect(power.body.token).toMatch(/^\d{20}$/);

    const ownerId = randomUUID();
    const storeId = randomUUID();
    await pool.query(
      `INSERT INTO identity.users (id, phone_hash, phone_enc) VALUES ($1, $2, '\\x01')`,
      [ownerId, Buffer.from(randomUUID())],
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [ownerId, storeId],
    );
    stores.set(ownerId, storeId);
    const owner = tokens.issue(ownerId, ['merchant_owner']).token;
    const sold = await buy(owner, {
      payWith: 'store_payout',
      approval: undefined,
    });
    expect(sold.body).toMatchObject({
      status: 'successful',
      payWith: 'store_payout',
      pointsUsed: 0,
    });
    expect(
      await books.balance(pool, {
        ownerType: 'merchant',
        ownerId: storeId,
        purpose: 'merchant_payable',
      }),
    ).toBe(50_000);
    expect((await buy(owner, { payWith: 'points' })).status).toBe(403);
    const list = (await call('GET', '/v1/bill-purchases', owner)).body
      .items as Purchase[];
    expect(list.map((p) => p.id)).toEqual([sold.body.id]);
  });
});
