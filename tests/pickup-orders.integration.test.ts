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
  FakeSaleCodeSender,
  verification,
} from '../apps/api/src/modules/verification/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 151),
  lookup: Buffer.alloc(32, 152),
  token: Buffer.alloc(32, 153),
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

describe.skipIf(!enabled)('pickup orders', () => {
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
    app = await NestFactory.create(
      appModule([
        users.module,
        products.module,
        shops.module,
        sales.module,
        made.module,
      ]),
      {
        logger: false,
      },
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

  it('places, accepts, packs and hands over an order, which becomes a verified sale', async () => {
    const { shop, malt, rice, owner, shopper, shopperId } = await setUp();
    const placed = await call('POST', '/v1/orders', shopper, {
      clientOrderId: `app-${randomUUID()}`,
      storeId: shop.id,
      fulfilment: 'pickup',
      lines: [
        { productId: malt, quantity: 3 },
        { productId: rice, quantity: 1 },
      ],
    });
    expect(placed.status).toBe(201);
    const order = placed.body as unknown as Order;
    expect(order).toMatchObject({
      status: 'placed',
      paymentStatus: 'held',
      totalKobo: 1_070_000,
      commissionKobo: 42_800,
    });
    expect(order.handoverCode).toMatch(/^\d{6}$/);

    // The store never sees the code; the shopper does, in their list too.
    const seen = (await call('GET', `/v1/orders/${order.id}`, owner))
      .body as unknown as Order;
    expect(seen.handoverCode).toBeNull();
    const mine = (await call('GET', '/v1/me/orders', shopper)).body
      .items as Order[];
    expect(mine[0]).toMatchObject({
      id: order.id,
      handoverCode: order.handoverCode,
    });
    const inbox = (
      await call('GET', `/v1/stores/${shop.id}/orders?status=placed`, owner)
    ).body.items as Order[];
    expect(inbox.map((o) => o.id)).toEqual([order.id]);

    expect(
      (await call('POST', `/v1/orders/${order.id}/accept`, owner)).body.status,
    ).toBe('accepted');
    // The rice is not on the shelf after all: it comes off, and the total with it.
    const ready = (
      await call('POST', `/v1/orders/${order.id}/ready`, owner, {
        unavailableProductIds: [rice],
      })
    ).body as unknown as Order;
    expect(ready).toMatchObject({
      status: 'ready',
      totalKobo: 120_000,
      commissionKobo: 4_800,
    });
    expect(ready.lines.map((l) => l.productId)).toEqual([malt]);

    expect(
      (
        await call('POST', `/v1/orders/${order.id}/handover`, owner, {
          code: '000000',
        })
      ).body.error,
    ).toBe('wrong_code');
    const done = (
      await call('POST', `/v1/orders/${order.id}/handover`, owner, {
        code: order.handoverCode,
      })
    ).body as unknown as Order;
    expect(done).toMatchObject({
      status: 'handed_over',
      paymentStatus: 'released',
      pointsEarned: 12,
    });
    const sale = await pool.query<{
      status: string;
      method: string;
      channel: string;
      customer_user_id: string;
      total_kobo: string;
    }>(
      'SELECT status, method, channel, customer_user_id, total_kobo FROM verification.sales WHERE id = $1',
      [done.saleId],
    );
    expect(sale.rows[0]).toEqual({
      status: 'verified',
      method: 'order_handover',
      channel: 'online',
      customer_user_id: shopperId,
      total_kobo: '120000',
    });
    const events = await pool.query<{ event_type: string }>(
      `SELECT event_type FROM orders.outbox WHERE aggregate_id = $1 ORDER BY event_type`,
      [order.id],
    );
    expect(events.rows.map((e) => e.event_type).sort()).toEqual(
      [
        'order.accepted',
        'order.handed_over',
        'order.placed',
        'order.ready',
      ].sort(),
    );
  });

  it('places once for a repeated app order ID, and refuses what the shop cannot sell', async () => {
    const { shop, malt, rice, shopper } = await setUp();
    const body = {
      clientOrderId: `app-${randomUUID()}`,
      storeId: shop.id,
      fulfilment: 'pickup',
      lines: [{ productId: malt, quantity: 1 }],
    };
    const first = await call('POST', '/v1/orders', shopper, body);
    const again = await call('POST', '/v1/orders', shopper, body);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    const tooMany = await call('POST', '/v1/orders', shopper, {
      ...body,
      clientOrderId: `app-${randomUUID()}`,
      lines: [{ productId: rice, quantity: 3 }],
    });
    expect(tooMany).toMatchObject({
      status: 409,
      body: { error: 'out_of_stock' },
    });
    const delivery = await call('POST', '/v1/orders', shopper, {
      ...body,
      clientOrderId: `app-${randomUUID()}`,
      fulfilment: 'delivery',
    });
    expect(delivery.body.error).toBe('invalid_fulfilment');
  });

  it('lets the shopper cancel only before the store accepts, and keeps strangers out', async () => {
    const { shop, malt, owner, shopper } = await setUp();
    const place = async () =>
      (
        await call('POST', '/v1/orders', shopper, {
          clientOrderId: `app-${randomUUID()}`,
          storeId: shop.id,
          fulfilment: 'pickup',
          lines: [{ productId: malt, quantity: 1 }],
        })
      ).body as unknown as Order;
    const a = await place();
    const cancelled = (
      await call('POST', `/v1/orders/${a.id}/cancel`, shopper, {
        reason: 'shopper_request',
      })
    ).body as unknown as Order;
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      paymentStatus: 'refunded',
      cancelReason: 'shopper_request',
      handoverCode: null,
    });
    const b = await place();
    await call('POST', `/v1/orders/${b.id}/accept`, owner);
    expect(
      (
        await call('POST', `/v1/orders/${b.id}/cancel`, shopper, {
          reason: 'shopper_request',
        })
      ).body.error,
    ).toBe('order_accepted');
    expect(
      (
        await call('POST', `/v1/orders/${b.id}/cancel`, owner, {
          reason: 'out_of_stock',
        })
      ).body.status,
    ).toBe('cancelled');
    const stranger = tokens.issue(randomUUID(), ['shopper']).token;
    expect((await call('GET', `/v1/orders/${b.id}`, stranger)).status).toBe(
      404,
    );
    expect(
      (await call('POST', `/v1/orders/${b.id}/accept`, shopper)).status,
    ).toBe(403);
  });

  it('cancels and refunds an order the store does not accept within the window, and counts the miss', async () => {
    const { shop, malt, owner, shopper } = await setUp();
    const order = (
      await call('POST', '/v1/orders', shopper, {
        clientOrderId: `app-${randomUUID()}`,
        storeId: shop.id,
        fulfilment: 'pickup',
        lines: [{ productId: malt, quantity: 1 }],
      })
    ).body as unknown as Order;
    clock.offset = 10 * 60_000 + 1_000;
    expect(
      (await call('POST', `/v1/orders/${order.id}/accept`, owner)).body.error,
    ).toBe('order_expired');
    expect(
      await inTransaction((c) => made.pickup.expireUnaccepted(c)),
    ).toContain(order.id);
    const after = (await call('GET', `/v1/orders/${order.id}`, shopper))
      .body as unknown as Order;
    expect(after).toMatchObject({
      status: 'cancelled',
      cancelReason: 'not_accepted_in_time',
      paymentStatus: 'refunded',
    });

    const late = (
      await call('POST', '/v1/orders', shopper, {
        clientOrderId: `app-${randomUUID()}`,
        storeId: shop.id,
        fulfilment: 'pickup',
        lines: [{ productId: malt, quantity: 1 }],
      })
    ).body as unknown as Order;
    clock.offset += 10 * 60_000 + 1_000;
    const ended = await inTransaction((c) => made.pickup.expireUnaccepted(c));
    expect(ended).toContain(late.id);
    const missed = await pool.query<{ missed_confirmations: number }>(
      'SELECT missed_confirmations FROM offers.stores WHERE id = $1',
      [shop.id],
    );
    expect(missed.rows[0].missed_confirmations).toBeGreaterThanOrEqual(1);
  });
});
