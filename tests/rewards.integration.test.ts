import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  registerSubscriber,
  relayOnce,
  type EventRecord,
} from '../apps/api/src/events.js';
import {
  catalogue,
  loadCatalogueSeed,
  NoRegistry,
} from '../apps/api/src/modules/catalogue/index.js';
import {
  fraud,
  FRAUD_SUBSCRIBER,
} from '../apps/api/src/modules/fraud/index.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import {
  ledger,
  ledgerModule,
  rewards,
  LEDGER_RISK_SUBSCRIBER,
  LEDGER_SALES_SUBSCRIBER,
} from '../apps/api/src/modules/ledger/index.js';
import {
  FakeChannel,
  NotificationsService,
} from '../apps/api/src/modules/notifications/index.js';
import {
  offers,
  OFFERS_SALES_SUBSCRIBER,
} from '../apps/api/src/modules/offers/index.js';
import {
  FakeSaleCodeSender,
  verification,
} from '../apps/api/src/modules/verification/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 131),
  lookup: Buffer.alloc(32, 132),
  token: Buffer.alloc(32, 133),
};

function newGtin(): string {
  const body = `5${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}
function newPhone(): string {
  return `+23490${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('rewards posting, end to end', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const signInCodes = new FakeSendCode();
  const users = identity({ pool, redis, keys, sendCode: signInCodes });
  const books = ledger();
  const products = catalogue({
    pool,
    registry: new NoRegistry(),
    stores: { nameOf: async () => null },
    storeOf: async () => null,
    brandsOf: async () => [],
    ledger: books,
  });
  const roleAt = (
    db: Parameters<typeof users.staff.storeRole>[0],
    caller: Parameters<typeof users.staff.storeRole>[1],
    storeId: string,
  ) => users.staff.storeRole(db, caller, storeId);
  const shops = offers({ pool, products: products.service, roleAt });
  const saleCodes = new FakeSaleCodeSender();
  const sales = verification({
    pool,
    qrKey: Buffer.alloc(32, 134),
    codes: saleCodes,
    roleAt,
    pricing: shops.service,
    stores: shops.service,
    shoppers: users.service,
  });
  const risk = fraud({ pool, stock: shops.service, stores: shops.service });
  const push = new FakeChannel('push');
  const notifications = new NotificationsService({
    pool,
    adapters: [push],
    contacts: { contactOf: async () => ({ pushTokens: ['device-token-1'] }) },
    phoneKey: (phone) => users.service.phoneHash(phone),
  });
  const posting = rewards({
    ledger: books,
    rates: shops.service,
    stores: shops.service,
    receipts: notifications,
  });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (
    method: string,
    path: string,
    token: string | null,
    body?: unknown,
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (token) headers.authorization = `Bearer ${token}`;
    if (method !== 'GET') headers['idempotency-key'] = randomUUID();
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
  const signIn = async (phone: string) => {
    expect((await call('POST', '/v1/auth/codes', null, { phone })).status).toBe(
      202,
    );
    const session = await call('POST', '/v1/auth/sessions', null, {
      phone,
      code: signInCodes.lastCode(phone),
    });
    expect(session.status).toBe(201);
    return session.body as unknown as {
      token: string;
      refreshToken: string;
      me: { id: string };
    };
  };
  // Every event through every subscriber, as the relays do in the running API.
  const drain = async () => {
    for (let round = 0; round < 1_000; round++) {
      const sales = await relayOnce(pool, 'verification', [
        shops.salesSubscriber,
        risk.subscriber,
        posting.salesSubscriber,
      ]);
      const checks = await relayOnce(pool, 'risk', [posting.riskSubscriber]);
      if (!sales && !checks) return;
    }
    throw new Error('The relays did not settle');
  };
  const balances = async (shopperId: string, storeId: string) => ({
    shopperPoints: await books.pointsOf(pool, shopperId),
    shopperKobo: await books.balance(pool, {
      ownerType: 'shopper',
      ownerId: shopperId,
      purpose: 'points_merchant_funded',
    }),
    merchantKobo: await books.balance(pool, {
      ownerType: 'merchant',
      ownerId: storeId,
      purpose: 'merchant_payable',
    }),
  });
  // Chappi's accounts are shared by every test file running alongside, so these read the
  // amounts a sale's own postings (and their reversals) put on them.
  const chappiForSale = async (
    saleId: string,
    purpose: 'revenue' | 'cap_rebate',
  ) =>
    Number(
      (
        await pool.query<{ kobo: string }>(
          `SELECT coalesce(sum(e.amount_kobo), 0) AS kobo
           FROM ledger.entries e JOIN ledger.accounts a ON a.id = e.account_id JOIN ledger.transactions t ON t.id = e.transaction_id
           WHERE a.purpose = $2 AND (t.source_id = $1
             OR t.reverses_id IN (SELECT id FROM ledger.transactions WHERE source_id = $1))`,
          [saleId, purpose],
        )
      ).rows[0].kobo,
    );

  // The flow a merchant and a shopper go through, over HTTP: sign in, open a store, set its
  // points rate, add an offer, record a sale, confirm the shopper's code.
  const flow = async (rateBps = 200) => {
    const ownerPhone = newPhone();
    const owner = await signIn(ownerPhone);
    const store = await inTransaction((c) =>
      shops.service.createStore(c, {
        ownerUserId: owner.me.id,
        name: 'Mallam Sani Provisions',
        storeType: 'independent',
        shopType: 'provisions',
        city: 'kano',
        area: 'Sabon Gari',
        lat: 12.01,
        lng: 8.53,
      }),
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [owner.me.id, store.id],
    );
    // A fresh session carries the owner's new store role.
    const refreshed = await call('POST', '/v1/auth/refresh', null, {
      refreshToken: owner.refreshToken,
    });
    expect(refreshed.status).toBe(201);
    const merchant = refreshed.body.token as string;
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/points-rate`, merchant, {
          pointsRateBps: rateBps,
        })
      ).body,
    ).toMatchObject({ pointsRateBps: rateBps });
    const gtin = newGtin();
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Beverages' }],
        products: [
          {
            gtin,
            brand: 'Dangote',
            name: `Dangote sugar ${gtin}`,
            size: '500g',
            category: 'Beverages',
          },
        ],
        starterLists: {},
      }),
    );
    const product = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = $1',
        [gtin],
      )
    ).rows[0].id;
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${store.id}/offers/${product}`,
          merchant,
          { priceKobo: 115_000, stock: 10 },
        )
      ).status,
    ).toBe(200);
    const shopperPhone = newPhone();
    const shopper = await signIn(shopperPhone);
    return { store, merchant, product, shopper, shopperPhone };
  };
  const sell = async (
    f: Awaited<ReturnType<typeof flow>>,
    quantity: number,
  ) => {
    const sale = await call(
      'POST',
      `/v1/stores/${f.store.id}/sales`,
      f.merchant,
      {
        clientSaleId: randomUUID(),
        lines: [{ productId: f.product, quantity }],
        paymentMethod: 'cash',
      },
    );
    expect(sale.status).toBe(201);
    const saleId = sale.body.id as string;
    expect(
      (
        await call('POST', `/v1/sales/${saleId}/phone-code`, f.merchant, {
          phone: f.shopperPhone,
        })
      ).status,
    ).toBe(200);
    const confirmed = await call(
      'POST',
      `/v1/sales/${saleId}/phone-code/confirm`,
      f.merchant,
      { code: saleCodes.lastCode(f.shopperPhone) },
    );
    expect(confirmed.body).toMatchObject({
      status: 'verified',
      shopperId: f.shopper.me.id,
    });
    await drain();
    return saleId;
  };

  beforeAll(async () => {
    await redis.connect();
    for (const [schema, name] of [
      ['verification', OFFERS_SALES_SUBSCRIBER],
      ['verification', FRAUD_SUBSCRIBER],
      ['verification', LEDGER_SALES_SUBSCRIBER],
      ['risk', LEDGER_RISK_SUBSCRIBER],
    ]) {
      await registerSubscriber(pool, schema, name);
    }
    await drain();
    app = await NestFactory.create(
      appModule([
        users.module,
        ledgerModule(books, pool),
        products.module,
        shops.module,
        sales.module,
      ]),
      { logger: false },
    );
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  }, 120_000);

  beforeEach(async () => {
    await redis.del(
      `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`,
    );
    const devices = await redis.keys('identity:codes-device:*');
    if (devices.length) await redis.del(...devices);
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('posts the merchant-funded points and the rewards fee to the exact kobo, with a receipt', async () => {
    const f = await flow(200);
    const saleId = await sell(f, 3);
    // 3 x N1,150 = N3,450 (345,000 kobo). Points at 2%: 6,900 kobo = 69 points. Rewards fee at
    // 0.5%: 1,725 kobo, inside the 2.5% monthly cap (8,625 kobo).
    const after = await balances(f.shopper.me.id, f.store.id);
    expect(after).toMatchObject({
      shopperPoints: 69,
      shopperKobo: -6_900,
      merchantKobo: 6_900 + 1_725,
    });
    expect(await chappiForSale(saleId, 'revenue')).toBe(-1_725);
    expect(await chappiForSale(saleId, 'cap_rebate')).toBe(0);
    expect(
      (await call('GET', '/v1/me/points', f.shopper.token)).body,
    ).toMatchObject({ points: 69 });
    const posted = await books.entriesBySource(pool, 'sale', saleId);
    expect(new Set(posted.map((e) => e.kind))).toEqual(
      new Set(['sale_rewards', 'fee']),
    );
    expect(await books.merchantMonth(pool, f.store.id)).toMatchObject({
      salesKobo: 345_000,
      chargedKobo: 1_725,
      rebatedKobo: 0,
    });

    const receipt = await pool.query<{
      id: string;
      data: Record<string, string>;
      channels: string[];
    }>(
      `SELECT id, data, channels FROM notify.messages WHERE recipient_user_id = $1 AND template_key = 'sale_receipt'`,
      [f.shopper.me.id],
    );
    expect(receipt.rows).toHaveLength(1);
    expect(receipt.rows[0]).toMatchObject({
      data: { points: '69', balance: '69', shop: 'Mallam Sani Provisions' },
      channels: ['in_app', 'push'],
    });
    const deliveries = async () =>
      (
        await pool.query<{ channel: string; status: string }>(
          'SELECT channel, status FROM notify.deliveries WHERE message_id = $1 ORDER BY channel',
          [receipt.rows[0].id],
        )
      ).rows;
    expect(await deliveries()).toEqual([
      { channel: 'in_app', status: 'sent' },
      { channel: 'push', status: 'queued' },
    ]);
    // The delivery worker sends what is queued, once. The queue is shared with the other test
    // files running alongside, so it is emptied before counting this receipt.
    while ((await notifications.sendQueued()) > 0);
    await notifications.sendQueued();
    expect(await deliveries()).toEqual([
      { channel: 'in_app', status: 'sent' },
      { channel: 'push', status: 'sent' },
    ]);
    const mine = push.sent.filter((m) => m.data.saleId === saleId);
    expect(mine.map((m) => m.text)).toEqual([
      'You earned 69 points at Mallam Sani Provisions. Your balance is 69 points.',
    ]);
  });

  it('posts once however often the verified sale is replayed', async () => {
    const f = await flow(100);
    const saleId = await sell(f, 1);
    const events = await pool.query<EventRecord>(
      `SELECT * FROM risk.outbox WHERE aggregate_id = $1 AND event_type IN ('sale.cleared', 'sale.flagged')`,
      [saleId],
    );
    const verified = await pool.query<EventRecord>(
      `SELECT * FROM verification.outbox WHERE aggregate_id = $1 AND event_type = 'sale.verified'`,
      [saleId],
    );
    for (let i = 0; i < 10; i++) {
      await inTransaction((c) => risk.subscriber.handle(verified.rows[0], c));
      await inTransaction((c) =>
        posting.riskSubscriber.handle(events.rows[0], c),
      );
    }
    const posted = await books.entriesBySource(pool, 'sale', saleId);
    expect(new Set(posted.map((e) => e.transactionId)).size).toBe(2);
    // N1,150 at 1%: 1,150 kobo is 11 whole points; the merchant pays for 11 points, not 11.5.
    expect(await balances(f.shopper.me.id, f.store.id)).toMatchObject({
      shopperPoints: 11,
      merchantKobo: 1_100 + 575,
    });
    const receipts = await pool.query(
      `SELECT 1 FROM notify.messages WHERE recipient_user_id = $1 AND template_key = 'sale_receipt'`,
      [f.shopper.me.id],
    );
    expect(receipts.rowCount).toBe(1);
  });

  it('returns every account to its prior balance when the sale is reversed', async () => {
    const f = await flow(300);
    const before = await balances(f.shopper.me.id, f.store.id);
    const monthBefore = await books.merchantMonth(pool, f.store.id);
    const saleId = await sell(f, 2);
    expect((await balances(f.shopper.me.id, f.store.id)).shopperPoints).toBe(
      69,
    );
    await inTransaction((c) =>
      sales.service.reverseSale(c, saleId, 'Customer returned the goods'),
    );
    await drain();
    expect(await balances(f.shopper.me.id, f.store.id)).toEqual(before);
    expect(await chappiForSale(saleId, 'revenue')).toBe(0);
    expect(await chappiForSale(saleId, 'cap_rebate')).toBe(0);
    expect(await books.merchantMonth(pool, f.store.id)).toEqual(monthBefore);
    const lots = await pool.query(
      'SELECT points_remaining::int AS left FROM ledger.point_lots WHERE shopper_user_id = $1',
      [f.shopper.me.id],
    );
    expect(lots.rows).toEqual([{ left: 0 }]);
    // Reversing again changes nothing.
    await inTransaction((c) => posting.service.reverse(c, saleId, 'again'));
    expect(await balances(f.shopper.me.id, f.store.id)).toEqual(before);
    expect(
      (await call('GET', `/v1/sales/${saleId}`, f.merchant)).body.status,
    ).toBe('unverified');
  });

  it('reverses a clawed-back sale, takes back only unspent points, and never posts a sale reversed first', async () => {
    const f = await flow(100);
    const saleId = await sell(f, 4);
    expect((await balances(f.shopper.me.id, f.store.id)).shopperPoints).toBe(
      46,
    );
    // The shopper spends 20 of the 46 points at the store before the claw-back.
    await inTransaction((c) =>
      books.spendPoints(c, {
        shopperId: f.shopper.me.id,
        points: 20,
        idempotencyKey: `spend:${randomUUID()}`,
        to: {
          ownerType: 'merchant',
          ownerId: f.store.id,
          purpose: 'merchant_payable',
        },
      }),
    );
    const clawback = {
      id: '1',
      aggregate_type: 'case',
      aggregate_id: randomUUID(),
      event_type: 'case.decided',
      payload: {
        decision: 'claw_back',
        saleIds: [saleId],
        storeId: f.store.id,
      },
    } as unknown as EventRecord;
    await inTransaction((c) => posting.riskSubscriber.handle(clawback, c));
    await inTransaction((c) => posting.riskSubscriber.handle(clawback, c));
    expect((await balances(f.shopper.me.id, f.store.id)).shopperPoints).toBe(0);
    const row = await pool.query(
      'SELECT status, reversal_reason FROM ledger.sale_rewards WHERE sale_id = $1',
      [saleId],
    );
    expect(row.rows[0]).toEqual({
      status: 'reversed',
      reversal_reason: 'Fraud case clawed back the sale',
    });
    // The fee is refunded whole; the 20 points spent stay spent.
    const month = await books.merchantMonth(pool, f.store.id);
    expect(month).toMatchObject({ salesKobo: 0, chargedKobo: 0 });

    const early = randomUUID();
    await inTransaction((c) =>
      posting.service.reverse(c, early, 'Reversed before posting'),
    );
    const late = await inTransaction((c) =>
      posting.service.post(c, {
        saleId: early,
        storeId: f.store.id,
        shopperId: f.shopper.me.id,
        totalKobo: 500_000,
        soldAt: new Date().toISOString(),
      }),
    );
    expect(late).toMatchObject({ posted: false, points: 0 });
    expect(await books.entriesBySource(pool, 'sale', early)).toEqual([]);
  });

  it('keeps each store on its own points rate, within the allowed range', async () => {
    const f = await flow(50);
    for (const bad of [49, 501, 1.5, '100']) {
      expect(
        (
          await call(
            'PUT',
            `/v1/stores/${f.store.id}/points-rate`,
            f.merchant,
            { pointsRateBps: bad },
          )
        ).body.error,
      ).toBe('invalid_rate');
    }
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${f.store.id}/points-rate`,
          f.shopper.token,
          { pointsRateBps: 100 },
        )
      ).status,
    ).toBe(403);
    expect(
      (await call('GET', `/v1/stores/${f.store.id}`, f.shopper.token)).body
        .pointsRateBps,
    ).toBe(50);
    // A small sale whose points round to nothing earns none and pays no rewards fee.
    const tiny = await inTransaction((c) =>
      posting.service.post(c, {
        saleId: randomUUID(),
        storeId: f.store.id,
        shopperId: f.shopper.me.id,
        totalKobo: 19_999,
        soldAt: new Date().toISOString(),
      }),
    );
    expect(tiny).toEqual({ posted: true, points: 0, feeKobo: 0 });
    expect(await books.merchantMonth(pool, f.store.id)).toMatchObject({
      salesKobo: 19_999,
      chargedKobo: 0,
    });
  });
});
