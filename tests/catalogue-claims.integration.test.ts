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

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 81),
  lookup: Buffer.alloc(32, 82),
  token: Buffer.alloc(32, 83),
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

describe.skipIf(!enabled)('starter lists and brand claims', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const brandMembers = new Map<string, string[]>();
  const products = catalogue({
    pool,
    registry: new NoRegistry(),
    stores: { nameOf: async () => null },
    storeOf: async (caller) => caller.storeId ?? null,
    brandsOf: async (caller) => brandMembers.get(caller.id) ?? [],
    ledger: books,
  });
  const tokens = users.authenticator['tokens'];
  const reviewer = tokens.issue(randomUUID(), ['ops_catalogue']).token;
  const merchant = tokens.issue(randomUUID(), [
    'shopper',
    'merchant_owner',
  ]).token;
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
  // A brand with a signed-in member, a funded wallet, and a live product.
  const brandWithProduct = async (walletKobo: number) => {
    const name = `Brand ${randomUUID().slice(0, 8)}`;
    const gtin = newGtin();
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Dairy' }],
        products: [
          {
            gtin,
            brand: name,
            name: `${name} Milk`,
            size: '400 g',
            category: 'Dairy',
          },
        ],
        starterLists: {},
      }),
    );
    const brandId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.brands WHERE name = $1',
        [name],
      )
    ).rows[0].id;
    const productId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = $1',
        [gtin],
      )
    ).rows[0].id;
    const member = randomUUID();
    brandMembers.set(member, [brandId]);
    if (walletKobo > 0) {
      await inTransaction((c) =>
        books.post(c, {
          kind: 'wallet_funding',
          idempotencyKey: `fund:${brandId}`,
          entries: [
            {
              account: { ownerType: 'partner', purpose: 'cash_at_partner' },
              amountKobo: walletKobo,
            },
            {
              account: {
                ownerType: 'brand',
                ownerId: brandId,
                purpose: 'brand_wallet',
              },
              amountKobo: -walletKobo,
            },
          ],
        }),
      );
    }
    return { brandId, productId, token: tokens.issue(member, ['brand']).token };
  };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, products.module]), {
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

  it('loads categories, products and starter lists from a seed, and loading again changes nothing', async () => {
    const rice = `Local rice ${randomUUID().slice(0, 6)}`;
    const malt = newGtin();
    const seed = {
      categories: [
        { name: 'Beverages' },
        { name: 'Malt drinks', parent: 'Beverages' },
        { name: 'Grains' },
      ],
      products: [
        {
          gtin: malt,
          brand: 'Maltina',
          name: 'Maltina Classic',
          size: '33cl',
          category: 'Malt drinks',
        },
        {
          gtin: null,
          brand: null,
          name: rice,
          size: '1 mudu',
          category: 'Grains',
        },
      ],
      starterLists: { provisions: [malt, rice] },
    };
    const first = await inTransaction((c) => loadCatalogueSeed(c, seed));
    expect(first).toMatchObject({ products: 2 });
    const again = await inTransaction((c) => loadCatalogueSeed(c, seed));
    expect(again).toMatchObject({ categories: 0, products: 0 });
    const parent = await pool.query(
      `SELECT p.slug FROM catalogue.categories c JOIN catalogue.categories p ON p.id = c.parent_id WHERE c.slug = 'malt-drinks'`,
    );
    expect(parent.rows[0].slug).toBe('beverages');

    const list = await call(
      'GET',
      '/v1/catalogue/starter-lists/provisions',
      merchant,
    );
    const items = list.body.items as {
      gtin: string | null;
      name: string;
      status: string;
    }[];
    expect(items.slice(-2).map((p) => p.name)).toEqual([
      'Maltina Classic',
      rice,
    ]);
    expect(items.every((p) => p.status === 'live')).toBe(true);
    const code = await pool.query(
      `SELECT chappi_code FROM catalogue.products WHERE name = $1`,
      [rice],
    );
    expect(code.rows[0].chappi_code).toMatch(/^CH[0-9]{8}$/);
    expect(
      (await call('GET', '/v1/catalogue/starter-lists/bukka', merchant)).body,
    ).toEqual({ shopType: 'bukka', items: [] });
    expect(
      (await call('GET', '/v1/catalogue/starter-lists/salon', merchant)).status,
    ).toBe(404);
    await expect(
      inTransaction((c) =>
        loadCatalogueSeed(c, {
          categories: [],
          products: [],
          starterLists: { provisions: ['00000000'] },
        }),
      ),
    ).rejects.toThrow('not in the seed');
    await expect(
      inTransaction((c) =>
        loadCatalogueSeed(c, {
          categories: [],
          products: [
            {
              gtin: '12345678',
              brand: 'x',
              name: 'x',
              size: '1 g',
              category: 'Grains',
            },
          ],
          starterLists: {},
        }),
      ),
    ).rejects.toThrow('barcode 12345678');
  });

  it('lets a brand claim a product, and charges the claim fee from its wallet when ops approve', async () => {
    const { brandId, productId, token } = await brandWithProduct(10_000_000);
    expect(
      (
        await call('POST', `/v1/brands/${randomUUID()}/claims`, token, {
          productId,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('POST', `/v1/brands/${brandId}/claims`, token, {
          productId: randomUUID(),
        })
      ).body.error,
    ).toBe('not_found');
    const asked = await call('POST', `/v1/brands/${brandId}/claims`, token, {
      productId,
    });
    expect(asked).toMatchObject({
      status: 201,
      body: { brandId, productId, status: 'requested', validFrom: null },
    });
    expect(
      (await call('POST', `/v1/brands/${brandId}/claims`, token, { productId }))
        .body.error,
    ).toBe('already_requested');
    expect(
      (
        (await call('GET', `/v1/brands/${brandId}/claims`, token)).body
          .items as unknown[]
      ).length,
    ).toBe(1);

    const queue = await call('GET', '/v1/ops/catalogue/claims', reviewer);
    expect((queue.body.items as { id: string }[]).map((c) => c.id)).toContain(
      asked.body.id,
    );
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/claims/${asked.body.id}/approve`,
          token,
          {},
        )
      ).status,
    ).toBe(403);
    const approved = await call(
      'POST',
      `/v1/ops/catalogue/claims/${asked.body.id}/approve`,
      reviewer,
      {},
    );
    expect(approved.body).toMatchObject({ status: 'approved' });
    const from = new Date(String(approved.body.validFrom));
    expect(new Date(String(approved.body.validUntil)).getUTCFullYear()).toBe(
      from.getUTCFullYear() + 1,
    );
    // ₦50,000 from the ₦100,000 wallet, to catalogue claim revenue, citing the fee version.
    expect(
      await books.balance(pool, {
        ownerType: 'brand',
        ownerId: brandId,
        purpose: 'brand_wallet',
      }),
    ).toBe(-5_000_000);
    const fee = await books.entriesBySource(
      pool,
      'brand_claim',
      String(asked.body.id),
    );
    expect(
      fee.find((e) => e.amountKobo === -5_000_000)?.feeScheduleId,
    ).toBeTruthy();
    const event = await pool.query(
      `SELECT payload FROM catalogue.outbox WHERE aggregate_id = $1 AND event_type = 'product.claimed'`,
      [productId],
    );
    expect(event.rows[0].payload).toMatchObject({
      productId,
      brandId,
      claimId: asked.body.id,
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/claims/${asked.body.id}/approve`,
          reviewer,
          {},
        )
      ).body.error,
    ).toBe('already_decided');

    // Another brand cannot take a product already claimed.
    const rival = await brandWithProduct(10_000_000);
    expect(
      (
        await call('POST', `/v1/brands/${rival.brandId}/claims`, rival.token, {
          productId,
        })
      ).body.error,
    ).toBe('already_claimed');
  });

  it('refuses to approve a claim the wallet cannot pay, and rejects with a reason', async () => {
    const poor = await brandWithProduct(1_000_000);
    const asked = await call(
      'POST',
      `/v1/brands/${poor.brandId}/claims`,
      poor.token,
      { productId: poor.productId },
    );
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/claims/${asked.body.id}/approve`,
          reviewer,
          {},
        )
      ).body.error,
    ).toBe('wallet_short');
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/claims/${asked.body.id}/reject`,
          reviewer,
          { note: '' },
        )
      ).body.error,
    ).toBe('note_required');
    const rejected = await call(
      'POST',
      `/v1/ops/catalogue/claims/${asked.body.id}/reject`,
      reviewer,
      { note: 'Not this brand' },
    );
    expect(rejected.body).toMatchObject({
      status: 'rejected',
      reason: 'Not this brand',
    });
    expect(
      await books.balance(pool, {
        ownerType: 'brand',
        ownerId: poor.brandId,
        purpose: 'brand_wallet',
      }),
    ).toBe(-1_000_000);
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/claims/${randomUUID()}/approve`,
          reviewer,
          {},
        )
      ).status,
    ).toBe(404);
  });

  it('expires approved claims after their year, freeing the product', async () => {
    const { brandId, productId, token } = await brandWithProduct(10_000_000);
    const asked = await call('POST', `/v1/brands/${brandId}/claims`, token, {
      productId,
    });
    await call(
      'POST',
      `/v1/ops/catalogue/claims/${asked.body.id}/approve`,
      reviewer,
      {},
    );
    const nextYear = new Date(Date.now() + 367 * 86_400_000);
    expect(
      await inTransaction((c) => products.claims.expire(c, nextYear)),
    ).toBeGreaterThanOrEqual(1);
    const claims = await call('GET', `/v1/brands/${brandId}/claims`, token);
    expect((claims.body.items as { status: string }[])[0].status).toBe(
      'expired',
    );
    expect(
      (await call('POST', `/v1/brands/${brandId}/claims`, token, { productId }))
        .status,
    ).toBe(201);
  });
});
