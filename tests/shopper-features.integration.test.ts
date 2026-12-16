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
import {
  inboxModule,
  NotificationsService,
} from '../apps/api/src/modules/notifications/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { orders } from '../apps/api/src/modules/orders/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 141),
  lookup: Buffer.alloc(32, 142),
  token: Buffer.alloc(32, 143),
};

function newGtin(): string {
  const body = `6${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)(
  'shops, shopping list and inbox for the shopper app',
  () => {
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
      roleAt: (db, caller, storeId) =>
        users.staff.storeRole(db, caller, storeId),
    });
    const lists = orders({
      pool,
      products: products.service,
      prices: shops.service,
      offers: shops.service,
      roleAt: (db, caller, storeId) =>
        users.staff.storeRole(db, caller, storeId),
      sales: { recordOrderSale: async () => ({ id: randomUUID() }) },
      codeKey: Buffer.alloc(32, 7),
    });
    const inbox = inboxModule(pool);
    const notifications = new NotificationsService({
      pool,
      adapters: [],
      contacts: { contactOf: async () => ({}) },
      phoneKey: () => Buffer.alloc(32),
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
    const shopper = () => tokens.issue(randomUUID(), ['shopper']);
    const store = async (name: string, at: { lat: number; lng: number }) => {
      const owner = (
        await pool.query<{ id: string }>(
          `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
          [Buffer.from(randomUUID())],
        )
      ).rows[0].id;
      return inTransaction((c) =>
        shops.service.createStore(c, {
          ownerUserId: owner,
          name,
          storeType: 'independent',
          shopType: 'provisions',
          city: 'abuja',
          area: 'Garki',
          ...at,
        }),
      );
    };

    beforeAll(async () => {
      await redis.connect();
      app = await NestFactory.create(
        appModule([
          users.module,
          products.module,
          shops.module,
          lists.module,
          inbox.module,
        ]),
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

    it('lists Chappi shops near the shopper, nearest first, and every shop without a location', async () => {
      // Somewhere new each run, so earlier runs' shops are out of range.
      const here = { lat: 8 + Math.random(), lng: 6 + Math.random() };
      const near = await store('Iya Basira Provisions', {
        lat: here.lat + 0.002,
        lng: here.lng,
      });
      const farther = await store('Alhaji Musa Stores', {
        lat: here.lat + 0.01,
        lng: here.lng,
      });
      await store('Faraway Mart', { lat: here.lat + 0.5, lng: here.lng });
      const { token } = shopper();
      const found = (
        await call('GET', `/v1/stores?lat=${here.lat}&lng=${here.lng}`, token)
      ).body.items as { id: string; distanceM: number }[];
      expect(found.map((s) => s.id)).toEqual([near.id, farther.id]);
      expect(found[0].distanceM).toBeGreaterThan(200);
      expect(found[0].distanceM).toBeLessThan(250);
      const all = (await call('GET', '/v1/stores?limit=100', token)).body
        .items as { id: string; distanceM: null }[];
      expect(all.length).toBeGreaterThanOrEqual(3);
      expect(all[0].distanceM).toBeNull();
      expect(
        (await call('GET', '/v1/stores?lat=200&lng=7', token)).body.error,
      ).toBe('invalid_location');
    });

    it('keeps a shopping list priced from the lowest live offer nearby', async () => {
      const gtins = [newGtin(), newGtin()];
      await inTransaction((c) =>
        loadCatalogueSeed(c, {
          categories: [{ name: 'Groceries' }],
          products: [
            {
              gtin: gtins[0],
              brand: 'Dangote',
              name: `Dangote sugar ${gtins[0]}`,
              size: '500g',
              category: 'Groceries',
            },
            {
              gtin: gtins[1],
              brand: 'Golden Penny',
              name: `Golden Penny semovita ${gtins[1]}`,
              size: '1kg',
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
      const sugar = await idOf(gtins[0]);
      const semo = await idOf(gtins[1]);
      const a = await store('Shop A', { lat: 9.1, lng: 7.2 });
      const b = await store('Shop B', { lat: 9.1, lng: 7.21 });
      await pool.query(
        `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $3, 120000, 5), ($2, $3, 115000, 2), ($2, $4, 90000, 0)`,
        [a.id, b.id, sugar, semo],
      );
      const { token } = shopper();
      expect((await call('GET', '/v1/me/shopping-list', token)).body).toEqual({
        items: [],
        estimate: null,
      });
      await call('PUT', `/v1/me/shopping-list/items/${sugar}`, token, {
        quantity: 2,
      });
      const list = await call(
        'PUT',
        `/v1/me/shopping-list/items/${semo}`,
        token,
        { quantity: 1 },
      );
      expect(list.status).toBe(200);
      expect(list.body).toEqual({
        items: [
          expect.objectContaining({
            productId: sugar,
            quantity: 2,
            priceKobo: 115_000,
            available: true,
            name: expect.stringContaining('500 g'),
          }),
          expect.objectContaining({
            productId: semo,
            quantity: 1,
            priceKobo: null,
            available: false,
          }),
        ],
        // 2 x N1,150 = N2,300; 1% of it is 23 points.
        estimate: { totalKobo: 230_000, points: 23 },
      });
      expect(
        (
          (
            await call('PUT', `/v1/me/shopping-list/items/${sugar}`, token, {
              quantity: 0,
            })
          ).body.items as unknown[]
        ).length,
      ).toBe(1);
      expect(
        (
          await call('PUT', `/v1/me/shopping-list/items/${semo}`, token, {
            quantity: 1000,
          })
        ).body.error,
      ).toBe('invalid_quantity');
      expect(
        (
          await call(
            'PUT',
            `/v1/me/shopping-list/items/${randomUUID()}`,
            token,
            { quantity: 1 },
          )
        ).status,
      ).toBe(404);
      const lists = await pool.query(
        "SELECT count(*)::int AS n FROM orders.outbox WHERE event_type = 'shopping_list.changed' AND payload->>'productId' = $1",
        [sugar],
      );
      expect(lists.rows[0].n).toBe(2);
    });

    it('shows the shopper their in-app messages, newest first, and marks them read', async () => {
      const id = randomUUID();
      const token = tokens.issue(id, ['shopper']).token;
      for (const points of ['12', '69']) {
        await inTransaction((c) =>
          notifications.queue(
            c,
            id,
            'sale_receipt',
            {
              points,
              balance: points,
              shop: 'Mallam Sani Provisions',
              saleId: randomUUID(),
            },
            ['in_app', 'push'],
          ),
        );
      }
      const read = await call('GET', '/v1/me/notifications', token);
      expect(read.body.unread).toBe(2);
      expect(read.body.items).toEqual([
        expect.objectContaining({
          title: 'Points earned',
          message:
            'You earned 69 points at Mallam Sani Provisions. Your balance is 69 points.',
          read: false,
        }),
        expect.objectContaining({
          message: expect.stringContaining('12 points'),
          read: false,
        }),
      ]);
      expect(
        (await call('POST', '/v1/me/notifications/read', token)).body,
      ).toEqual({ unread: 0 });
      expect(
        (await call('GET', '/v1/me/notifications', token)).body,
      ).toMatchObject({
        unread: 0,
        items: [expect.objectContaining({ read: true }), expect.anything()],
      });
      expect(
        (
          (await call('GET', '/v1/me/notifications', shopper().token)).body
            .items as unknown[]
        ).length,
      ).toBe(0);
    });
  },
);
