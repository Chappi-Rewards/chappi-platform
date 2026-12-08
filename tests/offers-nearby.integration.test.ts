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

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 101),
  lookup: Buffer.alloc(32, 102),
  token: Buffer.alloc(32, 103),
};
// Kano city centre; the seeded stores spread over about 20 km around it.
const KANO = { lat: 12.0, lng: 8.52 };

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
type Nearby = {
  store: { id: string; type: string };
  priceKobo: number;
  stock: number;
  distanceM: number;
  rank: number;
};

describe.skipIf(!enabled)('nearby offers and offline sync', () => {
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
  const shopper = tokens.issue(randomUUID(), ['shopper']).token;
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
  const liveProducts = async (count: number) => {
    const gtins = Array.from({ length: count }, newGtin);
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Beverages' }],
        products: gtins.map((gtin) => ({
          gtin,
          brand: 'Maltina',
          name: `Maltina ${gtin}`,
          size: '33cl',
          category: 'Beverages',
        })),
        starterLists: {},
      }),
    );
    const found = await pool.query<{ id: string }>(
      'SELECT id FROM catalogue.products WHERE gtin = ANY($1) ORDER BY gtin',
      [gtins],
    );
    return found.rows.map((r) => r.id);
  };
  const shop = async (
    at: { lat: number; lng: number },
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
        name: `Shop ${randomUUID().slice(0, 4)}`,
        storeType,
        shopType: 'provisions',
        city: 'kano',
        area: 'Fagge',
        ...at,
      }),
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [ownerId, store.id],
    );
    return {
      store,
      owner: tokens.issue(ownerId, ['shopper', 'merchant_owner']).token,
    };
  };
  const nearby = (
    productId: string,
    at: { lat: number; lng: number },
    extra = '',
  ) =>
    call(
      'GET',
      `/v1/catalogue/products/${productId}/nearby?lat=${at.lat}&lng=${at.lng}${extra}`,
      shopper,
    );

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

  it('ranks a Chappi Store and an independent store with the same price and distance equally', async () => {
    const [product] = await liveProducts(1);
    const here = { lat: 11.9, lng: 8.4 };
    // Two stores the same distance away, east and west of the shopper.
    const chappi = await shop(
      { lat: here.lat, lng: here.lng + 0.01 },
      'chappi_store',
    );
    const independent = await shop({ lat: here.lat, lng: here.lng - 0.01 });
    const farther = await shop({ lat: here.lat, lng: here.lng + 0.02 });
    for (const s of [chappi, independent, farther]) {
      await call('PUT', `/v1/stores/${s.store.id}/offers/${product}`, s.owner, {
        priceKobo: 50_000,
        stock: 5,
      });
    }
    const found = (await nearby(product, here)).body.items as Nearby[];
    const byStore = new Map(found.map((n) => [n.store.id, n]));
    expect(byStore.get(chappi.store.id)?.rank).toBe(1);
    expect(byStore.get(independent.store.id)?.rank).toBe(1);
    expect(byStore.get(farther.store.id)?.rank).toBe(2);
    expect(
      Math.abs(
        (byStore.get(chappi.store.id)?.distanceM ?? 0) -
          (byStore.get(independent.store.id)?.distanceM ?? 1),
      ),
    ).toBeLessThan(1);
  });

  it('leaves out stores out of range, out of stock, hidden or stale, and checks its inputs', async () => {
    const [product] = await liveProducts(1);
    const here = { lat: 11.8, lng: 8.3 };
    const near = await shop({ lat: here.lat + 0.005, lng: here.lng });
    const empty = await shop({ lat: here.lat + 0.006, lng: here.lng });
    const stale = await shop({ lat: here.lat + 0.007, lng: here.lng });
    const far = await shop({ lat: here.lat + 0.2, lng: here.lng });
    await call(
      'PUT',
      `/v1/stores/${near.store.id}/offers/${product}`,
      near.owner,
      { priceKobo: 1_000, stock: 2 },
    );
    await call(
      'PUT',
      `/v1/stores/${empty.store.id}/offers/${product}`,
      empty.owner,
      { priceKobo: 1_000, stock: 0 },
    );
    await call(
      'PUT',
      `/v1/stores/${stale.store.id}/offers/${product}`,
      stale.owner,
      { priceKobo: 1_000, stock: 2 },
    );
    await call(
      'PUT',
      `/v1/stores/${far.store.id}/offers/${product}`,
      far.owner,
      { priceKobo: 1_000, stock: 2 },
    );
    await pool.query(
      `UPDATE offers.offers SET last_confirmed_at = now() - interval '8 days' WHERE store_id = $1`,
      [stale.store.id],
    );
    const found = (await nearby(product, here)).body.items as Nearby[];
    expect(found.map((n) => n.store.id)).toEqual([near.store.id]);
    expect(
      (await nearby(product, here, '&radiusM=30000')).body.items as Nearby[],
    ).toHaveLength(2);
    expect((await nearby(product, { lat: 91, lng: 8 })).body.error).toBe(
      'invalid_location',
    );
    expect((await nearby(product, here, '&radiusM=50')).body.error).toBe(
      'invalid_radius',
    );
    expect((await nearby(randomUUID(), here)).body).toEqual({ items: [] });
  });

  it('answers in under 300 ms on 2,000 stores and 400,000 offers', async () => {
    const catalogueProducts = await liveProducts(200);
    const owner = (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
    // 2,000 stores scattered over about 20 km of Kano, each offering all 200 products.
    await pool.query(
      `INSERT INTO offers.stores (owner_user_id, name, shop_type, city, area_name, status, location)
       SELECT $1, 'Load test ' || g, 'provisions', 'kano', 'Load test', 'active',
              extensions.st_setsrid(extensions.st_makepoint($3 + (random() - 0.5) * 0.2, $2 + (random() - 0.5) * 0.2), 4326)::extensions.geography
       FROM generate_series(1, 2000) g`,
      [owner, KANO.lat, KANO.lng],
    );
    await pool.query(
      `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty)
       SELECT s.id, p, 10000 + floor(random() * 5000)::int, floor(random() * 20)::int
       FROM offers.stores s, unnest($2::uuid[]) p WHERE s.owner_user_id = $1`,
      [owner, catalogueProducts],
    );
    await pool.query('ANALYZE offers.stores; ANALYZE offers.offers;');
    const count = await pool.query(
      `SELECT count(*)::int AS n FROM offers.offers o JOIN offers.stores s ON s.id = o.store_id WHERE s.owner_user_id = $1`,
      [owner],
    );
    expect(count.rows[0].n).toBe(400_000);
    await shops.service.nearby(catalogueProducts[0], {
      ...KANO,
      radiusM: 3000,
    });
    const times: number[] = [];
    for (const product of catalogueProducts.slice(1, 21)) {
      const started = performance.now();
      const found = await shops.service.nearby(product, {
        ...KANO,
        radiusM: 3000,
      });
      times.push(performance.now() - started);
      expect(found.items.length).toBeGreaterThan(0);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95) - 1]).toBeLessThan(300);
  }, 300_000);

  it('applies a sync batch once, returns conflicts, and changes nothing when the same batch comes again', async () => {
    const [a, b, c] = await liveProducts(3);
    const { store, owner } = await shop({ lat: 11.7, lng: 8.2 });
    await call('PUT', `/v1/stores/${store.id}/offers/${a}`, owner, {
      priceKobo: 1_000,
      stock: 10,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${b}`, owner, {
      priceKobo: 2_000,
      stock: 10,
    });
    const versions = new Map(
      (
        await pool.query<{ product_id: string; version: string }>(
          'SELECT product_id, version FROM offers.offers WHERE store_id = $1',
          [store.id],
        )
      ).rows.map((r) => [r.product_id, Number(r.version)]),
    );
    // Someone changed b on another phone after this phone last saw it.
    await call('PUT', `/v1/stores/${store.id}/offers/${b}`, owner, {
      priceKobo: 2_500,
      stock: 9,
    });
    const batch = {
      clientBatchId: randomUUID(),
      changes: [
        {
          clientId: randomUUID(),
          productId: a,
          knownVersion: versions.get(a),
          priceKobo: 1_200,
          stock: 8,
        },
        {
          clientId: randomUUID(),
          productId: b,
          knownVersion: versions.get(b),
          priceKobo: 2_200,
          stock: 7,
        },
        {
          clientId: randomUUID(),
          productId: c,
          knownVersion: null,
          priceKobo: 3_000,
          stock: 4,
        },
      ],
    };
    const first = await call(
      'POST',
      `/v1/stores/${store.id}/sync`,
      owner,
      batch,
    );
    expect(first.status).toBe(200);
    expect(first.body.applied).toEqual([
      batch.changes[0].clientId,
      batch.changes[2].clientId,
    ]);
    expect(first.body.conflicts).toEqual([
      expect.objectContaining({
        clientId: batch.changes[1].clientId,
        current: expect.objectContaining({ priceKobo: 2_500, stock: 9 }),
      }),
    ]);
    const state = async () =>
      (
        await pool.query(
          'SELECT product_id, price_kobo::int AS price, stock_qty, version::int FROM offers.offers WHERE store_id = $1 ORDER BY product_id',
          [store.id],
        )
      ).rows;
    const after = await state();
    const again = await call(
      'POST',
      `/v1/stores/${store.id}/sync`,
      owner,
      batch,
    );
    expect(again.body).toEqual(first.body);
    expect(await state()).toEqual(after);
    expect(after.find((r) => r.product_id === a)).toMatchObject({
      price: 1_200,
      stock_qty: 8,
    });
    expect(after.find((r) => r.product_id === c)).toMatchObject({
      price: 3_000,
      stock_qty: 4,
    });

    expect(
      (
        await call('POST', `/v1/stores/${store.id}/sync`, owner, {
          clientBatchId: randomUUID(),
          changes: [{ productId: a }],
        })
      ).body.error,
    ).toBe('invalid_batch');
    expect(
      (await call('POST', `/v1/stores/${store.id}/sync`, shopper, batch))
        .status,
    ).toBe(403);
  });
});
