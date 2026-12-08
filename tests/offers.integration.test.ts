import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { registerSubscriber, relayOnce } from '../apps/api/src/events.js';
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
import {
  offers,
  OFFERS_SUBSCRIBER,
} from '../apps/api/src/modules/offers/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 91),
  lookup: Buffer.alloc(32, 92),
  token: Buffer.alloc(32, 93),
};

function newGtin(): string {
  const body = `2${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('stores and offers', () => {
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
  const shops = offers({
    pool,
    products: products.service,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
  });
  const tokens = users.authenticator['tokens'];
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (
    method: string,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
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
  const liveProduct = async () => {
    const gtin = newGtin();
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Beverages' }],
        products: [
          {
            gtin,
            brand: 'Maltina',
            name: `Maltina ${gtin}`,
            size: '33cl',
            category: 'Beverages',
          },
        ],
        starterLists: {},
      }),
    );
    return (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = $1',
        [gtin],
      )
    ).rows[0].id;
  };
  // A trading store with an owner who can sign in.
  const shop = async (
    storeType: 'independent' | 'chappi_store' = 'independent',
  ) => {
    const ownerId = (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
    const store = await inTransaction((c) =>
      shops.service.createStore(c, {
        ownerUserId: ownerId,
        name: `Alhaji Musa ${randomUUID().slice(0, 4)}`,
        storeType,
        shopType: 'provisions',
        city: 'kano',
        area: 'Sabon Gari',
        landmark: 'Opposite the mosque',
        lat: 12.0022,
        lng: 8.5919,
      }),
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [ownerId, store.id],
    );
    return {
      store,
      owner: tokens.issue(ownerId, ['shopper', 'merchant_owner']).token,
      ownerId,
    };
  };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(
      appModule([users.module, products.module, shops.module]),
      { logger: false },
    );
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

  it('opens a store and shows it as the apps expect, active once it has its place', async () => {
    const { store, owner } = await shop();
    expect(store).toMatchObject({
      type: 'independent',
      city: 'kano',
      area: 'Sabon Gari',
      pointsRateBps: 100,
      plan: 'basic',
    });
    const shown = await call('GET', `/v1/stores/${store.id}`, owner);
    expect(shown.body).toMatchObject({
      id: store.id,
      location: { lat: 12.0022, lng: 8.5919 },
      landmark: 'Opposite the mosque',
    });
    expect(
      (await call('GET', `/v1/stores/${randomUUID()}`, owner)).status,
    ).toBe(404);
    expect(await shops.service.nameOf(store.id)).toBe(store.name);
    await expect(
      inTransaction((c) =>
        shops.service.createStore(c, {
          ownerUserId: randomUUID(),
          name: store.name,
          storeType: 'independent',
          shopType: 'kiosk' as never,
          city: 'kano',
          area: 'Sabon Gari',
          lat: 12,
          lng: 8,
        }),
      ),
    ).rejects.toThrow('shop type');
  });

  it('sets price and stock through a counted movement, and lists the offer', async () => {
    const { store, owner } = await shop();
    const product = await liveProduct();
    const set = await call(
      'PUT',
      `/v1/stores/${store.id}/offers/${product}`,
      owner,
      { priceKobo: 65_000, stock: 24 },
    );
    expect(set).toMatchObject({
      status: 200,
      body: { storeId: store.id, priceKobo: 65_000, stock: 24, hidden: false },
    });
    expect((set.body.product as { id: string }).id).toBe(product);
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 70_000,
      stock: 20,
    });
    const moves = await pool.query(
      `SELECT m.delta, m.reason FROM offers.stock_movements m JOIN offers.offers o ON o.id = m.offer_id
       WHERE o.store_id = $1 ORDER BY m.recorded_at`,
      [store.id],
    );
    expect(moves.rows).toEqual([
      { delta: 24, reason: 'count' },
      { delta: -4, reason: 'count' },
    ]);
    const list = await call('GET', `/v1/stores/${store.id}/offers`, owner);
    expect(list.body.items).toEqual([
      expect.objectContaining({ priceKobo: 70_000, stock: 20 }),
    ]);
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
          priceKobo: 0,
          stock: 1,
        })
      ).body.error,
    ).toBe('invalid_offer');
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
          priceKobo: 1.5,
          stock: 1,
        })
      ).body.error,
    ).toBe('invalid_offer');
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${store.id}/offers/${randomUUID()}`,
          owner,
          { priceKobo: 100, stock: 1 },
        )
      ).status,
    ).toBe(404);
    const events = await pool.query(
      `SELECT event_type FROM offers.outbox WHERE aggregate_id = $1 ORDER BY id`,
      [
        (
          await pool.query('SELECT id FROM offers.offers WHERE store_id = $1', [
            store.id,
          ])
        ).rows[0].id,
      ],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual([
      'offer.changed',
      'offer.changed',
    ]);
  });

  it('lets only the owner or a store manager of that store set prices', async () => {
    const { store } = await shop();
    const other = await shop();
    const product = await liveProduct();
    const shopper = tokens.issue(randomUUID(), ['shopper']).token;
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/offers/${product}`, shopper, {
          priceKobo: 100,
          stock: 1,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${store.id}/offers/${product}`,
          other.owner,
          { priceKobo: 100, stock: 1 },
        )
      ).status,
    ).toBe(403);
    const cashierId = (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role, pin_hash) VALUES ($1, 'store', $2, 'cashier', '\\x01')`,
      [cashierId, store.id],
    );
    const cashier = tokens.issue(cashierId, ['merchant_staff'], store.id).token;
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/offers/${product}`, cashier, {
          priceKobo: 100,
          stock: 1,
        })
      ).body.error,
    ).toBe('not_allowed');
  });

  it('raises a low-stock alert when stock falls to the threshold', async () => {
    const { store, owner } = await shop();
    const product = await liveProduct();
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 10_000,
      stock: 10,
      lowStockThreshold: 3,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 10_000,
      stock: 5,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 10_000,
      stock: 3,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 10_000,
      stock: 2,
    });
    const offerId = (
      await pool.query('SELECT id FROM offers.offers WHERE store_id = $1', [
        store.id,
      ])
    ).rows[0].id;
    const alerts = await pool.query(
      `SELECT payload FROM offers.outbox WHERE aggregate_id = $1 AND event_type = 'stock.low'`,
      [offerId],
    );
    expect(alerts.rows).toEqual([
      {
        payload: expect.objectContaining({
          stock: 3,
          threshold: 3,
          storeId: store.id,
          productId: product,
        }),
      },
    ]);
    expect(
      (
        await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
          priceKobo: 1,
          stock: 1,
          lowStockThreshold: -1,
        })
      ).body.error,
    ).toBe('invalid_offer');
  });

  it('hides offers unconfirmed for 7 days, and a confirmation brings them back', async () => {
    const { store, owner } = await shop();
    const product = await liveProduct();
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 5_000,
      stock: 4,
    });
    await pool.query(
      `UPDATE offers.offers SET last_confirmed_at = now() - interval '8 days' WHERE store_id = $1`,
      [store.id],
    );
    expect(
      (
        (await call('GET', `/v1/stores/${store.id}/offers`, owner)).body
          .items as unknown[]
      ).length,
    ).toBe(0);
    expect(
      await inTransaction((c) => shops.service.hideStale(c)),
    ).toBeGreaterThanOrEqual(1);
    const hidden = await call(
      'GET',
      `/v1/stores/${store.id}/offers?includeHidden=true`,
      owner,
    );
    expect(hidden.body.items).toEqual([
      expect.objectContaining({ hidden: true }),
    ]);
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 5_000,
      stock: 4,
    });
    expect(
      (await call('GET', `/v1/stores/${store.id}/offers`, owner)).body.items,
    ).toEqual([expect.objectContaining({ hidden: false })]);
  });

  it('hides a store after three missed order confirmations until it is cleared', async () => {
    const { store, owner } = await shop();
    const product = await liveProduct();
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 5_000,
      stock: 4,
    });
    for (const expected of [1, 2]) {
      expect(
        await inTransaction((c) =>
          shops.service.recordMissedConfirmation(c, store.id),
        ),
      ).toEqual({ missed: expected, hidden: false });
    }
    expect(
      await inTransaction((c) =>
        shops.service.recordMissedConfirmation(c, store.id),
      ),
    ).toEqual({ missed: 3, hidden: true });
    expect(
      (await call('GET', `/v1/stores/${store.id}/offers`, owner)).body.items,
    ).toEqual([]);
    // Confirming an offer does not undo a store-level hide.
    await call('PUT', `/v1/stores/${store.id}/offers/${product}`, owner, {
      priceKobo: 5_000,
      stock: 4,
    });
    expect(
      (await call('GET', `/v1/stores/${store.id}/offers`, owner)).body.items,
    ).toEqual([]);
    await inTransaction((c) =>
      shops.service.clearMissedConfirmations(c, store.id),
    );
    expect(
      (await call('GET', `/v1/stores/${store.id}/offers`, owner)).body.items,
    ).toEqual([expect.objectContaining({ hidden: false })]);
  });

  it('moves offers to the product kept when catalogue products merge', async () => {
    const { store, owner } = await shop();
    const kept = await liveProduct();
    const dupe = await liveProduct();
    const onlyDupe = await shop();
    await call('PUT', `/v1/stores/${store.id}/offers/${kept}`, owner, {
      priceKobo: 5_000,
      stock: 4,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${dupe}`, owner, {
      priceKobo: 5_500,
      stock: 3,
    });
    await call(
      'PUT',
      `/v1/stores/${onlyDupe.store.id}/offers/${dupe}`,
      onlyDupe.owner,
      { priceKobo: 6_000, stock: 2 },
    );
    await registerSubscriber(pool, 'catalogue', OFFERS_SUBSCRIBER);
    await inTransaction((c) => products.service.merge(c, dupe, kept));
    for (let i = 0; i < 10_000; i++)
      if (!(await relayOnce(pool, 'catalogue', [shops.subscriber]))) break;
    const left = await pool.query(
      `SELECT store_id, stock_qty, listed FROM offers.offers WHERE product_id = $1`,
      [dupe],
    );
    expect(left.rows).toEqual([
      { store_id: store.id, stock_qty: 0, listed: false },
    ]);
    const keptOffers = await pool.query(
      `SELECT store_id, stock_qty FROM offers.offers WHERE product_id = $1 ORDER BY stock_qty`,
      [kept],
    );
    expect(keptOffers.rows).toEqual([
      { store_id: onlyDupe.store.id, stock_qty: 2 },
      { store_id: store.id, stock_qty: 7 },
    ]);
  });
});
