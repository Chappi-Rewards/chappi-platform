import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { catalogue, loadCatalogueSeed, NoRegistry } from '../apps/api/src/modules/catalogue/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { supply } from '../apps/api/src/modules/supply/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 201), lookup: Buffer.alloc(32, 202), token: Buffer.alloc(32, 203) };
type Reply = { status: number; body: Record<string, unknown> & { error?: string } };

describe.skipIf(!enabled)('restock routing', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const products = catalogue({ pool, registry: new NoRegistry(), stores: { nameOf: async () => null }, storeOf: async () => null, brandsOf: async () => [], ledger: books });
  const roleAt = (db: Parameters<typeof users.staff.storeRole>[0], caller: Parameters<typeof users.staff.storeRole>[1], storeId: string) =>
    users.staff.storeRole(db, caller, storeId);
  const shops = offers({ pool, products: products.service, roleAt });
  const distributorsOf = new Map<string, string[]>();
  const creditLeft = new Map<string, number>();
  const draws: { storeId: string; amountKobo: number }[] = [];
  const sold = new Map<string, number>();
  const routing = supply({
    pool,
    suppliersOf: async (caller) => distributorsOf.get(caller.id) ?? [],
    roleAt,
    stores: shops.service,
    products: products.service,
    sales: {
      unitsSold: async (_db, storeId, productId) => sold.get(`${storeId}:${productId}`) ?? 0,
      storeActivity: async (_db, storeId) => ({ lastSaleAt: sold.has(`${storeId}:active`) ? new Date().toISOString() : null }),
    },
    credit: {
      available: async (_db, storeId) => creditLeft.get(storeId) ?? 0,
      draw: async (_client, input) => {
        draws.push({ storeId: input.storeId, amountKobo: input.amountKobo });
      },
    },
    campaigns: { forDistributor: async (_db, productIds) => [{ campaignId: 'c1', brandName: 'Arewa Dairy', name: 'Malt month', productIds, startsOn: '2026-12-01', endsOn: '2026-12-31', status: 'live', storesJoined: 1 }] },
    ledger: books,
  });
  const tokens = users.authenticator['tokens'];
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (method: string, path: string, token: string, body?: unknown): Promise<Reply> => {
    const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    if (method !== 'GET') headers['idempotency-key'] = randomUUID();
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const inTransaction = async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } finally {
      client.release();
    }
  };

  // A distributor serving a store that stocks two of its products, with their people.
  const setUp = async () => {
    const tag = randomUUID().slice(0, 8);
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Drinks' }],
        products: [
          { gtin: null, brand: `Zuma ${tag}`, name: `Zuma Malt ${tag}`, size: '330 ml', category: 'Drinks' },
          { gtin: null, brand: `Zuma ${tag}`, name: `Zuma Water ${tag}`, size: '75 cl', category: 'Drinks' },
        ],
        starterLists: {},
      }),
    );
    const ids = (
      await pool.query<{ id: string; name: string }>(`SELECT id, name FROM catalogue.products WHERE name LIKE $1 ORDER BY name`, [`Zuma % ${tag}`])
    ).rows.map((r) => r.id);
    const [malt, water] = ids;
    const ownerId = (await pool.query<{ id: string }>(`INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`, [Buffer.from(randomUUID())])).rows[0].id;
    const shop = await inTransaction((c) =>
      shops.service.createStore(c, { ownerUserId: ownerId, name: `Garki Corner ${tag}`, storeType: 'independent', shopType: 'provisions', city: 'abuja', area: 'Garki', landmark: 'Area 11', lat: 9.03, lng: 7.49 }),
    );
    await pool.query(`INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`, [ownerId, shop.id]);
    await pool.query('INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, 50000, 4)', [shop.id, malt]);
    const supplierId = (await pool.query<{ id: string }>(`INSERT INTO supply.suppliers (name, kind, cities, categories) VALUES ($1, 'distributor', '{abuja}', '{Drinks}') RETURNING id`, [`Northern Star ${tag}`])).rows[0].id;
    const repId = (await pool.query<{ id: string }>(`INSERT INTO supply.supplier_reps (supplier_id, name) VALUES ($1, 'Sani Musa') RETURNING id`, [supplierId])).rows[0].id;
    await pool.query('INSERT INTO supply.supplier_stores (supplier_id, store_id, rep_id) VALUES ($1, $2, $3)', [supplierId, shop.id, repId]);
    const distributorUser = randomUUID();
    distributorsOf.set(distributorUser, [supplierId]);
    const otherSupplier = (await pool.query<{ id: string }>(`INSERT INTO supply.suppliers (name, kind) VALUES ($1, 'distributor') RETURNING id`, [`Other ${tag}`])).rows[0].id;
    return {
      malt,
      water,
      shop,
      supplierId,
      otherSupplier,
      owner: tokens.issue(ownerId, ['merchant_owner']).token,
      distributor: tokens.issue(distributorUser, ['distributor']).token,
      stranger: tokens.issue(randomUUID(), ['distributor']).token,
    };
  };
  type World = Awaited<ReturnType<typeof setUp>>;
  const order = (w: World, overrides: Record<string, unknown> = {}) => ({
    clientOrderId: `restock-${randomUUID()}`,
    supplierId: w.supplierId,
    payment: 'pay_on_delivery',
    lines: [
      { productId: w.malt, quantity: 12 },
      { productId: w.water, quantity: 24 },
    ],
    ...overrides,
  });
  const priced = async (w: World) => {
    expect((await call('PUT', `/v1/suppliers/${w.supplierId}/offers/${w.malt}`, w.distributor, { priceKobo: 42_000, minimumQuantity: 6 })).status).toBe(200);
    await call('PUT', `/v1/suppliers/${w.supplierId}/offers/${w.water}`, w.distributor, { priceKobo: 15_000, minimumQuantity: 12 });
  };
  const window = () => ({ from: new Date(Date.now() + 3_600_000).toISOString(), to: new Date(Date.now() + 7_200_000).toISOString() });

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, routing.module]), { logger: false });
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    await redis.del(`gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`);
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('lets a distributor price its products and a store order from it within its minimums', async () => {
    const w = await setUp();
    expect((await call('PUT', `/v1/suppliers/${w.supplierId}/offers/${w.malt}`, w.stranger, { priceKobo: 1, minimumQuantity: 1 })).status).toBe(403);
    expect((await call('PUT', `/v1/suppliers/${w.supplierId}/offers/${w.malt}`, w.distributor, { priceKobo: 0, minimumQuantity: 1 })).body.error).toBe('invalid_offer');
    expect((await call('PUT', `/v1/suppliers/${w.supplierId}/offers/${randomUUID()}`, w.distributor, { priceKobo: 1, minimumQuantity: 1 })).status).toBe(404);
    await priced(w);
    const listed = (await call('GET', `/v1/suppliers/${w.supplierId}/offers`, w.owner)).body.items as { priceKobo: number; minimumQuantity: number }[];
    expect(listed.map((o) => [o.priceKobo, o.minimumQuantity]).sort()).toEqual([[15_000, 12], [42_000, 6]]);
    expect((await call('GET', `/v1/stores/${w.shop.id}/suppliers`, w.owner)).body.items).toEqual([
      { id: w.supplierId, name: expect.stringContaining('Northern Star'), categories: ['Drinks'], areas: ['Abuja'] },
    ]);

    const refused = async (overrides: Record<string, unknown>) => (await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, order(w, overrides))).body.error;
    expect(await refused({ lines: [] })).toBe('invalid_order');
    expect(await refused({ payment: 'cash' })).toBe('invalid_payment');
    expect(await refused({ supplierId: w.otherSupplier })).toBe('not_found');
    expect(await refused({ lines: [{ productId: w.malt, quantity: 2 }] })).toBe('below_minimum');
    expect(await refused({ lines: [{ productId: randomUUID(), quantity: 6 }] })).toBe('unknown_product');
    expect(await refused({ payment: 'stock_credit' })).toBe('credit_not_available');

    const input = order(w);
    const placed = await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, input);
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ status: 'placed', totalKobo: 12 * 42_000 + 24 * 15_000, payment: 'pay_on_delivery', deliveredKobo: null, routingFeeKobo: null });
    const again = await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, input);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(placed.body.id);
    expect(((await call('GET', `/v1/suppliers/${w.supplierId}/restock-orders?status=placed`, w.distributor)).body.items as unknown[]).length).toBe(1);
    expect((await call('GET', `/v1/suppliers/${w.supplierId}/restock-orders`, w.stranger)).status).toBe(403);
    expect((await call('GET', `/v1/restock-orders/${placed.body.id}`, w.stranger)).status).toBe(404);
  });

  it('accepts with a window, takes in what arrived, and charges the routing fee on that alone', async () => {
    const w = await setUp();
    await priced(w);
    const placed = await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, order(w));
    const id = placed.body.id as string;
    expect((await call('POST', `/v1/restock-orders/${id}/confirm-delivery`, w.owner, { lines: [] })).body.error).toBe('restock_placed');
    expect((await call('POST', `/v1/restock-orders/${id}/accept`, w.owner, window())).status).toBe(403);
    expect((await call('POST', `/v1/restock-orders/${id}/accept`, w.distributor, { from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z' })).body.error).toBe('invalid_window');
    const accepted = await call('POST', `/v1/restock-orders/${id}/accept`, w.distributor, window());
    expect(accepted.body).toMatchObject({ status: 'accepted', deliveryWindow: { from: expect.any(String) } });
    expect((await call('POST', `/v1/restock-orders/${id}/decline`, w.distributor, { reason: 'Out of stock' })).body.error).toBe('restock_accepted');
    expect((await call('POST', `/v1/restock-orders/${id}/dispatch`, w.owner)).status).toBe(403);
    const dispatched = await call('POST', `/v1/restock-orders/${id}/dispatch`, w.distributor);
    expect(dispatched.body).toMatchObject({ status: 'dispatched' });
    expect((await call('POST', `/v1/restock-orders/${id}/dispatch`, w.distributor)).body.error).toBe('restock_dispatched');
    expect((await call('POST', `/v1/restock-orders/${id}/confirm-delivery`, w.distributor, { lines: [] })).status).toBe(403);
    expect((await call('POST', `/v1/restock-orders/${id}/confirm-delivery`, w.owner, { lines: [{ productId: w.malt, receivedQuantity: 12 }] })).body.error).toBe('invalid_confirmation');
    expect(
      (await call('POST', `/v1/restock-orders/${id}/confirm-delivery`, w.owner, { lines: [{ productId: w.malt, receivedQuantity: 13 }, { productId: w.water, receivedQuantity: 0 }] })).body.error,
    ).toBe('invalid_quantity');

    // Ten malts of twelve arrive, all the water: a short delivery is disputed.
    const confirmed = await call('POST', `/v1/restock-orders/${id}/confirm-delivery`, w.owner, {
      lines: [
        { productId: w.malt, receivedQuantity: 10 },
        { productId: w.water, receivedQuantity: 24 },
      ],
    });
    const delivered = 10 * 42_000 + 24 * 15_000;
    expect(confirmed.body).toMatchObject({ status: 'disputed', deliveredKobo: delivered, routingFeeKobo: delivered / 100, supplierNetKobo: delivered - delivered / 100 });
    const stock = await pool.query<{ stock_qty: number }>('SELECT stock_qty FROM offers.offers WHERE store_id = $1 AND product_id = $2', [w.shop.id, w.malt]);
    expect(stock.rows[0].stock_qty).toBe(14);
    expect(await books.balance(pool, { ownerType: 'supplier', ownerId: w.supplierId, purpose: 'supplier_payable' })).toBe(delivered / 100);

    sold.set(`${w.shop.id}:${w.malt}`, 7);
    sold.set(`${w.shop.id}:active`, 1);
    expect((await call('GET', `/v1/suppliers/${w.supplierId}/profile`, w.distributor)).body).toMatchObject({
      storesServed: 1,
      ordersDelivered: 1,
      deliveredKobo: delivered,
      fillRateBps: Math.floor((34 * 10_000) / 36),
      disputedOrders: 1,
      routingFeesKobo: delivered / 100,
    });
    const stores = (await call('GET', `/v1/suppliers/${w.supplierId}/stores`, w.distributor)).body.items as Record<string, unknown>[];
    expect(stores[0]).toMatchObject({ storeId: w.shop.id, orders: 1, deliveredKobo: delivered, landmark: 'Area 11' });
    expect(stores[0].products).toContainEqual(expect.objectContaining({ productId: w.malt, unitsDelivered: 10, unitsSold: 7 }));
    const settlements = (await call('GET', `/v1/suppliers/${w.supplierId}/settlements`, w.distributor)).body;
    expect(settlements).toMatchObject({ deliveredKobo: delivered, routingFeesKobo: delivered / 100, items: [expect.objectContaining({ paidBy: 'store' })] });
    expect((await call('GET', `/v1/suppliers/${w.supplierId}/reps`, w.distributor)).body.items).toEqual([
      { id: expect.any(String), name: 'Sani Musa', shopsBrought: 1, shopsActivated: 1, bonusEarnedKobo: 500_000 },
    ]);
    expect(((await call('GET', `/v1/suppliers/${w.supplierId}/campaigns`, w.distributor)).body.items as unknown[]).length).toBe(1);
    expect((await call('GET', `/v1/suppliers/${w.otherSupplier}/campaigns`, w.distributor)).status).toBe(403);
  });

  it('declines with a reason, and draws stock credit only on what was delivered', async () => {
    const w = await setUp();
    await priced(w);
    const declined = await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, order(w));
    expect((await call('POST', `/v1/restock-orders/${declined.body.id}/decline`, w.distributor, { reason: 'x' })).body.error).toBe('invalid_reason');
    expect((await call('POST', `/v1/restock-orders/${declined.body.id}/decline`, w.distributor, { reason: 'Out of malt this week' })).body).toMatchObject({
      status: 'declined',
      declineReason: 'Out of malt this week',
      routingFeeKobo: null,
    });

    creditLeft.set(w.shop.id, 10_000_000);
    const onCredit = await call('POST', `/v1/stores/${w.shop.id}/restock-orders`, w.owner, order(w, { payment: 'stock_credit', lines: [{ productId: w.malt, quantity: 6 }] }));
    expect(onCredit.status).toBe(201);
    await call('POST', `/v1/restock-orders/${onCredit.body.id}/accept`, w.distributor, window());
    const done = await call('POST', `/v1/restock-orders/${onCredit.body.id}/confirm-delivery`, w.owner, { lines: [{ productId: w.malt, receivedQuantity: 6 }] });
    expect(done.body).toMatchObject({ status: 'delivered', deliveredKobo: 6 * 42_000 });
    expect(draws).toContainEqual({ storeId: w.shop.id, amountKobo: 6 * 42_000 });
    const settled = (await call('GET', `/v1/suppliers/${w.supplierId}/settlements`, w.distributor)).body.items as Record<string, unknown>[];
    expect(settled[0]).toMatchObject({ paidBy: 'bank_stock_credit' });
    const events = await pool.query<{ event_type: string }>(`SELECT event_type FROM supply.outbox WHERE aggregate_id = $1 ORDER BY id`, [onCredit.body.id]);
    expect(events.rows.map((e) => e.event_type)).toEqual(['restock.placed', 'restock.accepted', 'restock.delivered']);
  });
});
