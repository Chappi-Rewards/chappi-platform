import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import {
  catalogue,
  FakeRegistry,
} from '../apps/api/src/modules/catalogue/index.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 71),
  lookup: Buffer.alloc(32, 72),
  token: Buffer.alloc(32, 73),
};

// A GTIN-13 no other run has used, with its check digit.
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

describe.skipIf(!enabled)('the master catalogue', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const registry = new FakeRegistry();
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const store = randomUUID();
  const ownerId = randomUUID();
  const products = catalogue({
    pool,
    brandsOf: async () => [],
    ledger: ledger(),
    registry,
    stores: {
      nameOf: async (id) => (id === store ? 'Alhaji Musa Provisions' : null),
    },
    storeOf: async (caller) =>
      caller.storeId ?? (caller.id === ownerId ? store : null),
  });
  const tokens = users.authenticator['tokens'];
  const owner = tokens.issue(ownerId, ['shopper', 'merchant_owner']).token;
  const reviewer = tokens.issue(randomUUID(), ['ops_catalogue']).token;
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
  const submit = (fields: Record<string, unknown> = {}) =>
    call('POST', '/v1/catalogue/submissions', owner, {
      clientSubmissionId: randomUUID(),
      brand: 'Golden Penny',
      name: `Spaghetti ${randomUUID().slice(0, 6)}`,
      size: '500 g',
      category: 'Pasta and noodles',
      gtin: newGtin(),
      photoUrl: null,
      ...fields,
    });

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

  it('turns a barcode GS1 knows but the catalogue does not into a pending product, once', async () => {
    const gtin = newGtin();
    registry.add({
      gtin,
      brand: 'Maltina',
      name: 'Maltina Classic',
      size: '33cl',
    });
    const first = await call(
      'GET',
      `/v1/catalogue/products?barcode=${gtin}`,
      owner,
    );
    expect(first.body.items).toEqual([
      expect.objectContaining({
        gtin,
        brand: 'Maltina',
        name: 'Maltina Classic',
        size: '330 ml',
        status: 'in_review',
        category: 'Uncategorised',
      }),
    ]);
    const lookups = registry.lookups;
    const again = await call(
      'GET',
      `/v1/catalogue/products?barcode=${gtin}`,
      shopper,
    );
    expect((again.body.items as { id: string }[])[0].id).toBe(
      (first.body.items as { id: string }[])[0].id,
    );
    expect(registry.lookups).toBe(lookups);
    const queued = await call('GET', '/v1/ops/catalogue/submissions', reviewer);
    expect(
      (
        queued.body.items as { product: { gtin: string }; storeName: string }[]
      ).find((i) => i.product.gtin === gtin),
    ).toMatchObject({
      storeName: 'Alhaji Musa Provisions',
    });
    expect(
      (await call('GET', `/v1/catalogue/products?barcode=${newGtin()}`, owner))
        .body.items,
    ).toEqual([]);
    expect(
      (await call('GET', '/v1/catalogue/products?barcode=12345678', owner)).body
        .error,
    ).toBe('invalid_barcode');
  });

  it('takes a store submission once, and refuses bad or known products', async () => {
    const clientSubmissionId = randomUUID();
    const sent = await submit({ clientSubmissionId, size: '50cl' });
    expect(sent).toMatchObject({
      status: 201,
      body: {
        status: 'in_review',
        brand: 'Golden Penny',
        size: '500 ml',
        category: 'Pasta and noodles',
      },
    });
    const repeat = await submit({ clientSubmissionId });
    expect(repeat.body.id).toBe(sent.body.id);
    expect((await submit({ gtin: sent.body.gtin })).body.error).toBe(
      'already_in_catalogue',
    );
    expect((await submit({ size: ' ' })).body.error).toBe('invalid_size');
    expect(
      (await submit({ size: 'Small bag', gtin: null })).body,
    ).toMatchObject({ size: 'Small bag', gtin: null });
    expect((await submit({ gtin: '5449000000997' })).body.error).toBe(
      'invalid_barcode',
    );
    expect((await submit({ gtin: null, photoUrl: 'ftp://x' })).body.error).toBe(
      'invalid_photo',
    );
    expect((await submit({ brand: '' })).body.error).toBe('invalid_product');
    expect((await submit({ clientSubmissionId: 'short' })).body.error).toBe(
      'invalid_product',
    );
    const loose = await submit({
      gtin: null,
      photoUrl: 'https://photos.chappi.store/rice.jpg',
      name: 'Local rice',
      size: '1 mudu',
    });
    expect(loose).toMatchObject({
      status: 201,
      body: { gtin: null, photoUrl: 'https://photos.chappi.store/rice.jpg' },
    });
    const code = await pool.query(
      'SELECT chappi_code FROM catalogue.products WHERE id = $1',
      [loose.body.id],
    );
    expect(code.rows[0].chappi_code).toMatch(/^CH[0-9]{8}$/);
    expect(
      (
        await call('POST', '/v1/catalogue/submissions', shopper, {
          clientSubmissionId: randomUUID(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          '/v1/catalogue/submissions',
          tokens.issue(randomUUID(), ['merchant_owner']).token,
          {
            clientSubmissionId: randomUUID(),
            brand: 'x',
            name: 'xx',
            size: '1 g',
            category: 'xx',
            gtin: newGtin(),
          },
        )
      ).body.error,
    ).toBe('no_store');
  });

  it('approves a product live under the brand and category the store gave', async () => {
    const sent = await submit({
      brand: 'Indomie',
      category: 'Pasta and noodles',
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${sent.body.id}/approve`,
          owner,
          {},
        )
      ).status,
    ).toBe(403);
    const approved = await call(
      'POST',
      `/v1/ops/catalogue/submissions/${sent.body.id}/approve`,
      reviewer,
      {},
    );
    expect(approved).toMatchObject({
      status: 200,
      body: { status: 'live', brand: 'Indomie', category: 'Pasta and noodles' },
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${sent.body.id}/approve`,
          reviewer,
          {},
        )
      ).body.error,
    ).toBe('already_reviewed');
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${randomUUID()}/approve`,
          reviewer,
          {},
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          'POST',
          '/v1/ops/catalogue/submissions/nope/approve',
          reviewer,
          {},
        )
      ).status,
    ).toBe(404);
    const found = await call(
      'GET',
      `/v1/catalogue/products?q=${encodeURIComponent(String(sent.body.name))}`,
      shopper,
    );
    expect((found.body.items as { id: string }[]).map((p) => p.id)).toContain(
      sent.body.id,
    );
    const events = await pool.query(
      `SELECT event_type FROM catalogue.outbox WHERE aggregate_id = $1 ORDER BY id`,
      [sent.body.id],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual([
      'product.created',
      'product.updated',
    ]);
  });

  it('rejects with a reason the store sees', async () => {
    const sent = await submit();
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${sent.body.id}/reject`,
          reviewer,
          { note: ' ' },
        )
      ).body.error,
    ).toBe('note_required');
    const rejected = await call(
      'POST',
      `/v1/ops/catalogue/submissions/${sent.body.id}/reject`,
      reviewer,
      { note: 'Photo is blurred' },
    );
    expect(rejected.body).toMatchObject({
      decision: 'rejected',
      reason: 'Photo is blurred',
      storeName: 'Alhaji Musa Provisions',
    });
    expect(
      (
        await call(
          'GET',
          `/v1/catalogue/products?barcode=${sent.body.gtin}`,
          owner,
        )
      ).body.items,
    ).toEqual([]);
  });

  it('spots a likely duplicate and merges into it, moving every reference and leaving no orphan', async () => {
    const name = `Peak Milk Powder ${randomUUID().slice(0, 4)}`;
    const live = await submit({
      brand: 'Peak',
      name,
      size: '400 g',
      category: 'Dairy',
    });
    await call(
      'POST',
      `/v1/ops/catalogue/submissions/${live.body.id}/approve`,
      reviewer,
      {},
    );
    const copy = await submit({
      brand: 'Peak',
      name: `${name} tin`,
      size: '400 g',
      category: 'Dairy',
      photoUrl: 'https://photos.chappi.store/peak.jpg',
    });
    const queue = await call('GET', '/v1/ops/catalogue/submissions', reviewer);
    const item = (
      queue.body.items as {
        product: { id: string };
        possibleDuplicates: { id: string }[];
        overdue: boolean;
      }[]
    ).find((i) => i.product.id === copy.body.id);
    expect(item?.possibleDuplicates.map((p) => p.id)).toContain(live.body.id);
    expect(item?.overdue).toBe(false);

    // Give the copy references of every kind the catalogue holds.
    const brand = await pool.query<{ id: string }>(
      `SELECT brand_id AS id FROM catalogue.products WHERE id = $1`,
      [live.body.id],
    );
    await pool.query(
      `INSERT INTO catalogue.synonyms (term, language, product_id) VALUES ('peak tin', 'pcm', $1)`,
      [copy.body.id],
    );
    const list = await pool.query<{
      id: string;
    }>(`INSERT INTO catalogue.starter_lists (shop_type) VALUES ('other')
      ON CONFLICT (shop_type) DO UPDATE SET shop_type = EXCLUDED.shop_type RETURNING id`);
    await pool.query(
      `DELETE FROM catalogue.starter_list_items WHERE starter_list_id = $1`,
      [list.rows[0].id],
    );
    await pool.query(
      `INSERT INTO catalogue.starter_list_items VALUES ($1, $2, 1), ($1, $3, 2)`,
      [list.rows[0].id, copy.body.id, live.body.id],
    );
    await pool.query(
      `INSERT INTO catalogue.brand_claims (brand_id, product_id) VALUES ($1, $2)`,
      [brand.rows[0].id, copy.body.id],
    );

    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${copy.body.id}/approve`,
          reviewer,
          { mergeIntoProductId: copy.body.id },
        )
      ).body.error,
    ).toBe('invalid_merge');
    expect(
      (
        await call(
          'POST',
          `/v1/ops/catalogue/submissions/${copy.body.id}/approve`,
          reviewer,
          { mergeIntoProductId: randomUUID() },
        )
      ).body.error,
    ).toBe('invalid_merge');
    const merged = await call(
      'POST',
      `/v1/ops/catalogue/submissions/${copy.body.id}/approve`,
      reviewer,
      { mergeIntoProductId: live.body.id },
    );
    expect(merged.body.id).toBe(live.body.id);

    const orphans = await pool.query(
      `SELECT 'images' AS kind FROM catalogue.product_images WHERE product_id = $1
       UNION ALL SELECT 'synonyms' FROM catalogue.synonyms WHERE product_id = $1
       UNION ALL SELECT 'starter' FROM catalogue.starter_list_items WHERE product_id = $1
       UNION ALL SELECT 'claims' FROM catalogue.brand_claims WHERE product_id = $1
       UNION ALL SELECT 'resolved' FROM catalogue.product_submissions WHERE resolved_product_id = $1`,
      [copy.body.id],
    );
    expect(orphans.rows).toEqual([]);
    expect(
      (
        await pool.query(
          `SELECT count(*)::int AS n FROM catalogue.starter_list_items WHERE starter_list_id = $1`,
          [list.rows[0].id],
        )
      ).rows[0].n,
    ).toBe(1);
    expect(
      (
        await pool.query(
          `SELECT status, merged_into FROM catalogue.products WHERE id = $1`,
          [copy.body.id],
        )
      ).rows[0],
    ).toEqual({
      status: 'merged',
      merged_into: live.body.id,
    });
    // A scan of the merged barcode finds the product kept.
    const scanned = await call(
      'GET',
      `/v1/catalogue/products?barcode=${copy.body.gtin}`,
      owner,
    );
    expect((scanned.body.items as { id: string }[])[0].id).toBe(live.body.id);
    const event = await pool.query(
      `SELECT payload FROM catalogue.outbox WHERE aggregate_id = $1 AND event_type = 'product.merged'`,
      [copy.body.id],
    );
    expect(event.rows[0].payload).toEqual({
      productId: copy.body.id,
      mergedInto: live.body.id,
    });
  });

  it('marks and announces products waiting past 24 hours, once each', async () => {
    const sent = await submit();
    await pool.query(
      `UPDATE catalogue.product_submissions SET created_at = now() - interval '25 hours' WHERE product_id = $1`,
      [sent.body.id],
    );
    const queue = await call('GET', '/v1/ops/catalogue/submissions', reviewer);
    expect(
      (
        queue.body.items as { product: { id: string }; overdue: boolean }[]
      ).find((i) => i.product.id === sent.body.id)?.overdue,
    ).toBe(true);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      expect(
        await products.service.alertOverdue(client),
      ).toBeGreaterThanOrEqual(1);
      expect(await products.service.alertOverdue(client)).toBe(0);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const alert = await pool.query(
      `SELECT count(*)::int AS n FROM catalogue.outbox WHERE aggregate_id = $1 AND event_type = 'catalogue.review_overdue'`,
      [sent.body.id],
    );
    expect(alert.rows[0].n).toBe(1);
  });
});
