import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  catalogue,
  loadCatalogueSeed,
  NoRegistry,
} from '../apps/api/src/modules/catalogue/index.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { orders } from '../apps/api/src/modules/orders/index.js';
import {
  FakePaymentPartner,
  payments,
  PAYMENTS_ORDERS_SUBSCRIBER,
} from '../apps/api/src/modules/payments/index.js';
import { registerSubscriber, relayOnce } from '../apps/api/src/events.js';
import {
  FakeSaleCodeSender,
  verification,
} from '../apps/api/src/modules/verification/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 161),
  lookup: Buffer.alloc(32, 162),
  token: Buffer.alloc(32, 163),
};

function newGtin(): string {
  const body = `6${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

type Order = {
  id: string;
  status: string;
  paymentStatus: string;
  totalKobo: number;
  commissionKobo: number;
  handoverCode: string | null;
  cancelReason: string | null;
  saleId: string | null;
  pointsEarned: number;
  lines: { productId: string; quantity: number; lineTotalKobo: number }[];
};
type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('paying for pickup orders', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const products = catalogue({
    pool,
    registry: new NoRegistry(),
    stores: { nameOf: async () => null },
    storeOf: async () => null,
    brandsOf: async () => [],
    ledger: ledger(),
  });
  const roleAt = (
    db: Parameters<typeof users.staff.storeRole>[0],
    caller: Parameters<typeof users.staff.storeRole>[1],
    storeId: string,
  ) => users.staff.storeRole(db, caller, storeId);
  const shops = offers({ pool, products: products.service, roleAt });
  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const sales = verification({
    pool,
    qrKey: Buffer.alloc(32, 9),
    codes: new FakeSaleCodeSender(),
    roleAt,
    pricing: shops.service,
    shoppers: users.service,
    stores: shops.service,
    now,
  });
  const made = orders({
    pool,
    products: products.service,
    prices: shops.service,
    offers: shops.service,
    roleAt,
    sales: sales.service,
    codeKey: Buffer.alloc(32, 10),
    now,
  });
  const books = ledger();
  const partner = new FakePaymentPartner(Buffer.alloc(32, 11));
  const pay = payments({
    pool,
    partner,
    orders: made.pickup,
    approve: (db, userId, approval) =>
      users.account.approveSpending(
        db,
        userId,
        approval as Parameters<typeof users.account.approveSpending>[2],
      ),
    ledger: books,
  });
  const tokens = users.authenticator['tokens'];
  // Delivers every waiting order event to Payments.
  const relay = async () => {
    while (await relayOnce(pool, 'orders', [pay.ordersSubscriber]));
  };
  const balance = (ref: Parameters<typeof books.balance>[1]) =>
    books.balance(pool, ref);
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

  // A shop with two products in stock, its owner's token and a shopper's token.
  const setUp = async () => {
    const gtins = [newGtin(), newGtin()];
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Groceries' }],
        products: [
          {
            gtin: gtins[0],
            brand: 'Sunrise',
            name: `Sunrise Malt ${gtins[0]}`,
            size: '330 ml',
            category: 'Groceries',
          },
          {
            gtin: gtins[1],
            brand: 'Arewa',
            name: `Arewa Rice ${gtins[1]}`,
            size: '5 kg',
            category: 'Groceries',
          },
        ],
        starterLists: {},
      }),
    );
    const idOf = async (gtin: string) =>
      (
        await pool.query<{ id: string }>(
          'SELECT id FROM catalogue.products WHERE gtin = $1',
          [gtin],
        )
      ).rows[0].id;
    const malt = await idOf(gtins[0]);
    const rice = await idOf(gtins[1]);
    const ownerId = (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
    const shop = await inTransaction((c) =>
      shops.service.createStore(c, {
        ownerUserId: ownerId,
        name: 'Alhaji Musa Stores',
        storeType: 'independent',
        shopType: 'provisions',
        city: 'abuja',
        area: 'Nyanya',
        lat: 9.02,
        lng: 7.56,
      }),
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [ownerId, shop.id],
    );
    await pool.query(
      `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, 40000, 10), ($1, $3, 950000, 2)`,
      [shop.id, malt, rice],
    );
    const owner = tokens.issue(ownerId, ['merchant_owner']).token;
    const shopperId = randomUUID();
    const shopper = tokens.issue(shopperId, ['shopper']).token;
    return { shop, malt, rice, owner, shopper, shopperId };
  };

  beforeAll(async () => {
    await redis.connect();
    await registerSubscriber(pool, 'orders', PAYMENTS_ORDERS_SUBSCRIBER);
    app = await NestFactory.create(
      appModule([
        users.module,
        products.module,
        shops.module,
        sales.module,
        made.module,
        pay.module,
      ]),
      { logger: false },
    );
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    clock.offset = 0;
    await redis.del(
      `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`,
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  const placeMalt = async (
    shopper: string,
    storeId: string,
    malt: string,
    quantity: number,
  ) =>
    (
      await call('POST', '/v1/orders', shopper, {
        clientOrderId: `app-${randomUUID()}`,
        storeId,
        fulfilment: 'pickup',
        lines: [{ productId: malt, quantity }],
      })
    ).body as unknown as Order;
  const transfer = async (
    reference: string,
    amountKobo: number,
    transferId: string = randomUUID(),
    signature?: string,
  ) => {
    const notice = {
      reference,
      transferId,
      amountKobo,
      paidAt: new Date().toISOString(),
    };
    const response = await fetch(`${base}/v1/payments/callbacks/fake`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-chappi-signature': signature ?? partner.sign(notice),
      },
      body: JSON.stringify(notice),
    });
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    };
  };
  const handOver = async (owner: string, order: Order) => {
    await call('POST', `/v1/orders/${order.id}/accept`, owner);
    await call('POST', `/v1/orders/${order.id}/ready`, owner, {
      unavailableProductIds: [],
    });
    return (
      await call('POST', `/v1/orders/${order.id}/handover`, owner, {
        code: order.handoverCode,
      })
    ).body;
  };

  it('pays by transfer into a one-time account, holds it, and settles to the store less the commission', async () => {
    const { shop, malt, owner, shopper } = await setUp();
    const order = await placeMalt(shopper, shop.id, malt, 3);
    const account = (
      await call('GET', `/v1/orders/${order.id}/payment`, shopper)
    ).body;
    expect(account).toMatchObject({
      orderId: order.id,
      amountKobo: 120_000,
      bankName: 'Payrep MFB',
      paid: false,
    });
    expect(account.accountNumber).toMatch(/^\d{10}$/);
    // Asked again, the same account.
    expect(
      (await call('GET', `/v1/orders/${order.id}/payment`, shopper)).body
        .accountNumber,
    ).toBe(account.accountNumber);
    const checkoutId = (
      await pool.query<{ id: string }>(
        `SELECT id FROM payments.checkouts WHERE order_id = $1`,
        [order.id],
      )
    ).rows[0].id;

    expect(
      (await transfer(checkoutId, 120_000, 'tr-a', 'f'.repeat(64))).status,
    ).toBe(401);
    expect(
      (await transfer(checkoutId, 120_000, `tr-${order.id}`)).body,
    ).toEqual({ recorded: true });
    expect(
      (await call('GET', `/v1/orders/${order.id}/payment`, shopper)).body.paid,
    ).toBe(true);
    const collections = await pool.query(
      'SELECT 1 FROM payments.collections WHERE checkout_id = $1',
      [checkoutId],
    );
    expect(collections.rowCount).toBe(1);

    const heldBefore = await balance({
      ownerType: 'chappi',
      purpose: 'orders_held',
    });
    const payableBefore = await balance({
      ownerType: 'merchant',
      ownerId: shop.id,
      purpose: 'merchant_payable',
    });
    expect((await handOver(owner, order)).status).toBe('handed_over');
    await relay();
    expect(
      Math.abs(
        (await balance({ ownerType: 'chappi', purpose: 'orders_held' })) - heldBefore,
      ),
    ).toBe(120_000);
    const fee = await pool.query<{ amount: string }>(
      `SELECT -e.amount_kobo AS amount FROM ledger.entries e JOIN ledger.transactions t ON t.id = e.transaction_id
       JOIN ledger.accounts a ON a.id = e.account_id
       WHERE t.idempotency_key = $1 AND a.purpose = 'revenue'`,
      [`order-commission:${order.id}`],
    );
    expect(Number(fee.rows[0].amount)).toBe(4_800);
    const payable = await balance({
      ownerType: 'merchant',
      ownerId: shop.id,
      purpose: 'merchant_payable',
    });
    expect(payableBefore - payable).toBeLessThanOrEqual(120_000);
    expect(payableBefore - payable).toBeGreaterThanOrEqual(120_000 - 4_800);
  });

  it('refunds a paid transfer when the order is cancelled, through the partner', async () => {
    const { shop, malt, shopper } = await setUp();
    const order = await placeMalt(shopper, shop.id, malt, 2);
    await call('GET', `/v1/orders/${order.id}/payment`, shopper);
    const checkoutId = (
      await pool.query<{ id: string }>(
        `SELECT id FROM payments.checkouts WHERE order_id = $1`,
        [order.id],
      )
    ).rows[0].id;
    await transfer(checkoutId, 80_000, `tr-${order.id}`);
    await call('POST', `/v1/orders/${order.id}/cancel`, shopper, {
      reason: 'shopper_request',
    });
    await relay();
    const row = await pool.query<{ status: string; refund_kobo: string }>(
      'SELECT status, refund_kobo FROM payments.checkouts WHERE id = $1',
      [checkoutId],
    );
    expect(row.rows[0]).toEqual({ status: 'refunded', refund_kobo: '80000' });
    await pay.orders.sendRefunds();
    expect(partner.refunds).toContainEqual({
      reference: checkoutId,
      amountKobo: 80_000,
    });
    expect(
      (
        await pool.query(
          'SELECT refund_sent_at FROM payments.checkouts WHERE id = $1',
          [checkoutId],
        )
      ).rows[0].refund_sent_at,
    ).not.toBeNull();
  });

  it('pays with points approved by the PIN, spending them only at handover', async () => {
    const { shop, malt, owner, shopper, shopperId } = await setUp();
    await inTransaction((c) =>
      books.issuePoints(c, {
        shopperId,
        points: 5_000,
        funder: { type: 'chappi_engagement' },
        idempotencyKey: `test-points:${shopperId}`,
      }),
    );
    await pool.query(
      `INSERT INTO identity.users (id, phone_hash, phone_enc) VALUES ($1, $2, '\\x01')`,
      [shopperId, Buffer.from(randomUUID())],
    );
    const pin = await call('PUT', '/v1/me/transaction-pin', shopper, { pin: '1357' });
    expect(pin.status).toBe(200);
    const order = await placeMalt(shopper, shop.id, malt, 3);
    const wrong = await call(
      'POST',
      `/v1/orders/${order.id}/pay-with-points`,
      shopper,
      { approval: { method: 'pin', pin: '0000' } },
    );
    expect(wrong.status).toBe(400);
    const paid = await call(
      'POST',
      `/v1/orders/${order.id}/pay-with-points`,
      shopper,
      { approval: { method: 'pin', pin: '1357' } },
    );
    expect(paid).toMatchObject({ status: 200, body: { id: order.id } });
    expect(await books.pointsOf(pool, shopperId)).toBe(5_000);
    expect(
      (await call('GET', `/v1/orders/${order.id}/payment`, shopper)).body.error,
    ).toBe('paid_with_points');
    await handOver(owner, order);
    await relay();
    expect(await books.pointsOf(pool, shopperId)).toBe(5_000 - 1_200);
  });
});
