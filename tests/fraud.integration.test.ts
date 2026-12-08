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
  fraud,
  type VerifiedSale,
} from '../apps/api/src/modules/fraud/index.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 121),
  lookup: Buffer.alloc(32, 122),
  token: Buffer.alloc(32, 123),
};
const DAY = 86_400_000;

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};
type Case = {
  id: string;
  storeId: string;
  storeName: string;
  status: string;
  heldKobo: number;
  clawedBackKobo: number;
  flags: { rule: string; detail: string; saleId?: string }[];
  pending: { action: string; requestedBy: string } | null;
  decisions: { action: string; outcome: string; approvedBy: string | null }[];
  paymentConfirmedShareBps: number | null;
  notes: { note: string; by: string }[];
};

// Noon in Lagos, `days` days ago, so a sale's day never straddles midnight.
function lagosNoon(daysAgo: number, minutes = 0): Date {
  const today = new Date();
  const noon = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
    11,
    0,
  );
  return new Date(noon - daysAgo * DAY + minutes * 60_000);
}

describe.skipIf(!enabled)('fraud limits', () => {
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
  // Recorded stock per store and product; the real one is Offers (tested below).
  const stockBook = new Map<string, number>();
  const risk = fraud({
    pool,
    stock: {
      stockBefore: async (_db, storeId, _saleId, productIds) =>
        new Map(
          productIds.map((p) => [p, stockBook.get(`${storeId}/${p}`) ?? 1_000]),
        ),
    },
    stores: shops.service,
  });
  const tokens = users.authenticator['tokens'];
  const person = (role: string) => {
    const id = randomUUID();
    return { id, token: tokens.issue(id, [role]).token };
  };
  const opsA = person('ops_fraud');
  const opsB = person('ops_finance');
  const support = person('ops_support');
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
  const newStore = async (name = 'Iya Basira Provisions') => {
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
        city: 'kaduna',
        area: 'Barnawa',
        lat: 10.48,
        lng: 7.43,
      }),
    );
  };
  // A sale as Verification publishes it.
  const sale = (
    storeId: string,
    shopperId: string,
    lines: {
      productId: string;
      quantity: number;
      campaignEligible?: boolean;
    }[],
    soldAt: Date = lagosNoon(0),
    paymentConfirmed = false,
  ): VerifiedSale => ({
    saleId: randomUUID(),
    storeId,
    shopperId,
    method: 'sale_qr',
    paymentConfirmed,
    totalKobo: lines.reduce((sum, l) => sum + l.quantity * 10_000, 0),
    soldAt: soldAt.toISOString(),
    verifiedAt: soldAt.toISOString(),
    lines: lines.map((l) => ({
      productId: l.productId,
      quantity: l.quantity,
      campaignEligible: l.campaignEligible ?? true,
      gtin: null,
    })),
  });
  const check = (s: VerifiedSale) =>
    inTransaction((c) => risk.service.check(c, s));
  const flagsOf = async (s: VerifiedSale) => (await check(s)).reasons;

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, risk.module]), {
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

  it('allows 3 units of a campaign product a day per shopper and flags the 4th', async () => {
    const store = await newStore();
    const shopper = randomUUID();
    const malt = randomUUID();
    expect(
      await flagsOf(
        sale(store.id, shopper, [{ productId: malt, quantity: 2 }]),
      ),
    ).toEqual([]);
    expect(
      await flagsOf(
        sale(
          store.id,
          shopper,
          [{ productId: malt, quantity: 1 }],
          lagosNoon(0, 30),
        ),
      ),
    ).toEqual([]);
    expect(
      await flagsOf(
        sale(
          store.id,
          shopper,
          [{ productId: malt, quantity: 1 }],
          lagosNoon(0, 60),
        ),
      ),
    ).toEqual(['shopper_unit_limit']);
    // Unbarcoded goods carry no campaigns, so the limit does not apply to them.
    expect(
      await flagsOf(
        sale(
          store.id,
          shopper,
          [{ productId: randomUUID(), quantity: 9, campaignEligible: false }],
          lagosNoon(0, 90),
        ),
      ),
    ).toEqual([]);
  });

  it('allows 10 units of a campaign product a week per shopper and flags the 11th', async () => {
    const store = await newStore();
    const shopper = randomUUID();
    const malt = randomUUID();
    for (const daysAgo of [6, 5, 4]) {
      expect(
        await flagsOf(
          sale(
            store.id,
            shopper,
            [{ productId: malt, quantity: 3 }],
            lagosNoon(daysAgo),
          ),
        ),
      ).toEqual([]);
    }
    expect(
      await flagsOf(
        sale(
          store.id,
          shopper,
          [{ productId: malt, quantity: 1 }],
          lagosNoon(1),
        ),
      ),
    ).toEqual([]);
    const over = await check(
      sale(store.id, shopper, [{ productId: malt, quantity: 1 }]),
    );
    expect(over.reasons).toEqual(['shopper_unit_limit']);
    expect(over.details[0]).toMatch(/11 units .* 7 days; the limit is 10/);
    // A flagged sale is not a rewarded one, so it does not count towards the next.
    expect(
      await flagsOf(
        sale(
          store.id,
          shopper,
          [{ productId: malt, quantity: 1 }],
          lagosNoon(-8),
        ),
      ),
    ).toEqual([]);
  });

  it('rewards one phone at 2 stores a day and flags the 3rd', async () => {
    const [a, b, c] = [
      await newStore('A'),
      await newStore('B'),
      await newStore('C'),
    ];
    const shopper = randomUUID();
    const loose = (n: number) => [
      { productId: randomUUID(), quantity: n, campaignEligible: false },
    ];
    expect(await flagsOf(sale(a.id, shopper, loose(1)))).toEqual([]);
    expect(
      await flagsOf(sale(b.id, shopper, loose(1), lagosNoon(0, 10))),
    ).toEqual([]);
    expect(
      await flagsOf(sale(a.id, shopper, loose(1), lagosNoon(0, 20))),
    ).toEqual([]);
    expect(
      await flagsOf(sale(c.id, shopper, loose(1), lagosNoon(0, 30))),
    ).toEqual(['phone_rewarded_at_too_many_stores']);
    expect(await flagsOf(sale(c.id, shopper, loose(1), lagosNoon(-1)))).toEqual(
      [],
    );
  });

  it('caps a product at 3 times the store baseline from its first 4 weeks', async () => {
    const store = await newStore();
    const rice = randomUUID();
    // First 4 weeks: 8 units in all, so 2 a week; the cap is 6 a week.
    for (const daysAgo of [40, 33, 26, 20]) {
      expect(
        await flagsOf(
          sale(
            store.id,
            randomUUID(),
            [{ productId: rice, quantity: 2, campaignEligible: false }],
            lagosNoon(daysAgo),
          ),
        ),
      ).toEqual([]);
    }
    expect(
      await flagsOf(
        sale(
          store.id,
          randomUUID(),
          [{ productId: rice, quantity: 4, campaignEligible: false }],
          lagosNoon(3),
        ),
      ),
    ).toEqual([]);
    expect(
      await flagsOf(
        sale(
          store.id,
          randomUUID(),
          [{ productId: rice, quantity: 2, campaignEligible: false }],
          lagosNoon(1),
        ),
      ),
    ).toEqual([]);
    const over = await check(
      sale(store.id, randomUUID(), [
        { productId: rice, quantity: 1, campaignEligible: false },
      ]),
    );
    expect(over.reasons).toEqual(['product_weekly_sales_above_baseline']);
    expect(over.details[0]).toMatch(/7 units .* cap is 6/);
    const baseline = await pool.query(
      'SELECT weekly_units::float AS w FROM risk.store_baselines WHERE store_id = $1 AND product_id = $2',
      [store.id, rice],
    );
    expect(baseline.rows[0].w).toBe(2);
  });

  it('allows units up to the recorded stock and flags more', async () => {
    const store = await newStore();
    const milk = randomUUID();
    stockBook.set(`${store.id}/${milk}`, 5);
    expect(
      await flagsOf(
        sale(store.id, randomUUID(), [
          { productId: milk, quantity: 5, campaignEligible: false },
        ]),
      ),
    ).toEqual([]);
    expect(
      await flagsOf(
        sale(store.id, randomUUID(), [
          { productId: milk, quantity: 6, campaignEligible: false },
        ]),
      ),
    ).toEqual(['units_above_recorded_stock']);
  });

  it('reads recorded stock from Offers as it was before the sale', async () => {
    const [product] = await (async () => {
      const gtin = `4${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
      const sum = [...gtin]
        .reverse()
        .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
      const full = gtin + ((10 - (sum % 10)) % 10);
      await inTransaction((c) =>
        loadCatalogueSeed(c, {
          categories: [{ name: 'Dairy' }],
          products: [
            {
              gtin: full,
              brand: 'Peak',
              name: 'Peak milk',
              size: '160g',
              category: 'Dairy',
            },
          ],
          starterLists: {},
        }),
      );
      return (
        await pool.query<{ id: string }>(
          'SELECT id FROM catalogue.products WHERE gtin = $1',
          [full],
        )
      ).rows.map((r) => r.id);
    })();
    const store = await newStore();
    await pool.query(
      `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, 30000, 4)`,
      [store.id, product],
    );
    const saleId = randomUUID();
    expect(
      (await shops.service.stockBefore(pool, store.id, saleId, [product])).get(
        product,
      ),
    ).toBe(4);
    await inTransaction((c) =>
      shops.service.takeSaleStock(c, {
        saleId,
        storeId: store.id,
        verifiedAt: new Date().toISOString(),
        lines: [{ productId: product, quantity: 3 }],
      }),
    );
    expect(
      (await shops.service.stockBefore(pool, store.id, saleId, [product])).get(
        product,
      ),
    ).toBe(4);
    expect(
      (
        await shops.service.stockBefore(pool, store.id, randomUUID(), [product])
      ).get(product),
    ).toBe(1);
  });

  it('records each sale once, publishes the outcome and opens one case per flagged store', async () => {
    const store = await newStore('Alhaji Musa Stores');
    const shopper = randomUUID();
    const malt = randomUUID();
    const clean = sale(
      store.id,
      shopper,
      [{ productId: malt, quantity: 3 }],
      lagosNoon(0),
      true,
    );
    const first = await check(clean);
    expect(first).toMatchObject({ outcome: 'clean' });
    expect(first.durationMs).toBeLessThan(200);
    expect(await check(clean)).toMatchObject({ outcome: 'clean' });
    const one = sale(
      store.id,
      shopper,
      [{ productId: malt, quantity: 1 }],
      lagosNoon(0, 5),
    );
    const two = sale(
      store.id,
      shopper,
      [{ productId: malt, quantity: 2 }],
      lagosNoon(0, 6),
    );
    await check(one);
    await check(two);
    const events = await pool.query<{
      event_type: string;
      aggregate_id: string;
    }>(
      'SELECT event_type, aggregate_id FROM risk.outbox WHERE aggregate_id = ANY($1) ORDER BY id',
      [[clean.saleId, one.saleId, two.saleId]],
    );
    expect(events.rows.map((e) => [e.aggregate_id, e.event_type])).toEqual([
      [clean.saleId, 'sale.cleared'],
      [one.saleId, 'sale.flagged'],
      [two.saleId, 'sale.flagged'],
    ]);
    const checks = await pool.query(
      'SELECT count(*)::int AS n FROM risk.sale_checks WHERE sale_id = $1',
      [clean.saleId],
    );
    expect(checks.rows[0].n).toBe(1);
    expect(await risk.service.outcome(pool, one.saleId)).toBe('flagged');
    expect(await risk.service.outcome(pool, clean.saleId)).toBe('clean');

    const list = (
      await call('GET', '/v1/ops/fraud-cases?status=open', support.token)
    ).body.items as Case[];
    const found = list.filter((c) => c.storeId === store.id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      storeName: 'Alhaji Musa Stores',
      status: 'open',
      heldKobo: 0,
    });
    expect(found[0].flags.map((f) => [f.rule, f.saleId])).toEqual([
      ['shopper_unit_limit', one.saleId],
      ['shopper_unit_limit', two.saleId],
    ]);
    // 1 of the store's 3 checked sales is payment-confirmed; shown, never used to relax a limit.
    expect(found[0].paymentConfirmedShareBps).toBe(3333);
    await inTransaction((c) => risk.service.paymentConfirmed(c, one.saleId));
    expect(
      (
        (await call('GET', `/v1/ops/fraud-cases/${found[0].id}`, support.token))
          .body as unknown as Case
      ).paymentConfirmedShareBps,
    ).toBe(6667);
  });

  it('checks sales and keeps payment confirmations as Verification publishes them', async () => {
    const store = await newStore();
    const s = sale(store.id, randomUUID(), [
      { productId: randomUUID(), quantity: 1 },
    ]);
    const event = (type: string, payload: unknown) =>
      ({
        id: '1',
        aggregate_type: 'sale',
        aggregate_id: s.saleId,
        event_type: type,
        payload,
      }) as unknown as Parameters<typeof risk.subscriber.handle>[0];
    await inTransaction((c) =>
      risk.subscriber.handle(event('sale.created', {}), c),
    );
    expect(await risk.service.outcome(pool, s.saleId)).toBeNull();
    await inTransaction((c) =>
      risk.subscriber.handle(event('sale.verified', s), c),
    );
    await inTransaction((c) =>
      risk.subscriber.handle(
        event('sale.payment_confirmed', { saleId: s.saleId }),
        c,
      ),
    );
    const row = await pool.query(
      'SELECT outcome, payment_confirmed FROM risk.sale_checks WHERE sale_id = $1',
      [s.saleId],
    );
    expect(row.rows[0]).toEqual({ outcome: 'clean', payment_confirmed: true });
  });

  it('holds, then releases, claws back or suspends only with a second person', async () => {
    const opened = async () => {
      const store = await newStore();
      const shopper = randomUUID();
      const malt = randomUUID();
      await check(sale(store.id, shopper, [{ productId: malt, quantity: 4 }]));
      const list = (await call('GET', '/v1/ops/fraud-cases', opsA.token)).body
        .items as Case[];
      return list.find((c) => c.storeId === store.id) as Case;
    };
    const c = await opened();
    expect(
      (
        await call('POST', `/v1/ops/fraud-cases/${c.id}/hold`, support.token, {
          amountKobo: 5000,
          note: 'hold it',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('POST', `/v1/ops/fraud-cases/${c.id}/actions`, opsA.token, {
          action: 'release_hold',
          note: 'nothing held',
        })
      ).body.error,
    ).toBe('case_open');
    const held = await call(
      'POST',
      `/v1/ops/fraud-cases/${c.id}/hold`,
      opsA.token,
      { amountKobo: 450_000, note: 'Hold bonuses while we look' },
    );
    expect(held.body).toMatchObject({ status: 'holding', heldKobo: 450_000 });
    expect(
      (
        await call('POST', `/v1/ops/fraud-cases/${c.id}/hold`, opsA.token, {
          amountKobo: 1,
          note: 'again',
        })
      ).body.error,
    ).toBe('case_holding');
    const noted = await call(
      'POST',
      `/v1/ops/fraud-cases/${c.id}/notes`,
      opsA.token,
      { note: 'Field agent visited; shelf was empty' },
    );
    expect((noted.body as unknown as Case).notes.map((n) => n.note)).toEqual([
      'Field agent visited; shelf was empty',
    ]);
    expect(
      (
        await call('POST', `/v1/ops/fraud-cases/${c.id}/actions`, opsA.token, {
          action: 'clawback',
          amountKobo: 450_001,
          note: 'too much',
        })
      ).body.error,
    ).toBe('invalid_amount');
    const asked = await call(
      'POST',
      `/v1/ops/fraud-cases/${c.id}/actions`,
      opsA.token,
      { action: 'clawback', amountKobo: 300_000, note: 'Claim exceeds stock' },
    );
    expect((asked.body as unknown as Case).pending).toMatchObject({
      action: 'clawback',
      requestedBy: opsA.id,
    });
    expect(
      (
        await call('POST', `/v1/ops/fraud-cases/${c.id}/actions`, opsA.token, {
          action: 'suspend',
          note: 'and suspend',
        })
      ).body.error,
    ).toBe('action_pending');
    expect(
      (
        await call(
          'POST',
          `/v1/ops/fraud-cases/${c.id}/actions/approve`,
          opsA.token,
        )
      ).body.error,
    ).toBe('same_person');
    const approved = await call(
      'POST',
      `/v1/ops/fraud-cases/${c.id}/actions/approve`,
      opsB.token,
    );
    expect(approved.body).toMatchObject({
      status: 'clawed_back',
      heldKobo: 0,
      clawedBackKobo: 300_000,
      pending: null,
    });
    expect(
      (approved.body as unknown as Case).decisions.map((d) => [
        d.action,
        d.outcome,
        d.approvedBy,
      ]),
    ).toEqual([
      ['hold', 'done', null],
      ['clawback', 'done', opsB.id],
    ]);
    const decided = await pool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM risk.outbox WHERE event_type = 'case.decided' AND aggregate_id = $1`,
      [c.id],
    );
    expect(decided.rows[0].payload).toMatchObject({
      caseId: c.id,
      storeId: c.storeId,
      decision: 'claw_back',
      amountKobo: 300_000,
    });
    expect((decided.rows[0].payload.saleIds as string[]).length).toBe(1);

    // Rejected, then a release.
    const r = await opened();
    await call('POST', `/v1/ops/fraud-cases/${r.id}/hold`, opsA.token, {
      amountKobo: 10_000,
      note: 'Hold for review',
    });
    await call('POST', `/v1/ops/fraud-cases/${r.id}/actions`, opsA.token, {
      action: 'release_hold',
      note: 'Looks fine',
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/fraud-cases/${r.id}/actions/reject`,
          opsB.token,
          { note: 'no' },
        )
      ).body.error,
    ).toBe('note_required');
    const rejected = await call(
      'POST',
      `/v1/ops/fraud-cases/${r.id}/actions/reject`,
      opsB.token,
      { note: 'Wait for the audit' },
    );
    expect(rejected.body).toMatchObject({ status: 'holding', pending: null });
    await call('POST', `/v1/ops/fraud-cases/${r.id}/actions`, opsA.token, {
      action: 'release_hold',
      note: 'Audit matched',
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/fraud-cases/${r.id}/actions/approve`,
          opsB.token,
        )
      ).body,
    ).toMatchObject({ status: 'cleared', heldKobo: 0 });

    // A suspension, straight from an open case.
    const s = await opened();
    await call('POST', `/v1/ops/fraud-cases/${s.id}/actions`, opsA.token, {
      action: 'suspend',
      note: 'Repeated stock breaches',
    });
    expect(
      (
        await call(
          'POST',
          `/v1/ops/fraud-cases/${s.id}/actions/approve`,
          opsB.token,
        )
      ).body,
    ).toMatchObject({ status: 'suspended' });
    const suspended = await pool.query(
      `SELECT payload FROM risk.outbox WHERE event_type = 'store.suspended' AND aggregate_id = $1`,
      [s.storeId],
    );
    expect(suspended.rows[0].payload).toMatchObject({
      storeId: s.storeId,
      caseId: s.id,
    });
    // A new flag at a decided store opens a new case.
    await check(
      sale(s.storeId, randomUUID(), [{ productId: randomUUID(), quantity: 4 }]),
    );
    const again = (
      (await call('GET', '/v1/ops/fraud-cases', opsA.token)).body
        .items as Case[]
    ).filter((x) => x.storeId === s.storeId);
    expect(again.map((x) => x.status).sort()).toEqual(['open', 'suspended']);
    expect(
      (await call('GET', `/v1/ops/fraud-cases/${randomUUID()}`, opsA.token))
        .status,
    ).toBe(404);
  });

  it('checks a sale in under 200 ms at the 95th percentile with 1 million sales of history', async () => {
    // 1,000,000 lines over 60 days, 2,000 stores, 50,000 shoppers and 500 products.
    const owner = (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
    const made = await pool.query<{ id: string }>(
      `INSERT INTO offers.stores (owner_user_id, name, shop_type, city, area_name, status, location)
       SELECT $1, 'Load test ' || g, 'provisions', 'kano', 'Load test', 'active',
              extensions.st_setsrid(extensions.st_makepoint(8.5, 12.0), 4326)::extensions.geography
       FROM generate_series(1, 2000) g RETURNING id`,
      [owner],
    );
    const ids = await pool.query<{ shoppers: string[]; products: string[] }>(
      `SELECT (SELECT array_agg(platform.uuid_v7()) FROM generate_series(1, 50000)) AS shoppers,
              (SELECT array_agg(platform.uuid_v7()) FROM generate_series(1, 500)) AS products`,
    );
    const stores = made.rows.map((r) => r.id);
    const { shoppers, products: catalogueIds } = ids.rows[0];
    await pool.query(
      `INSERT INTO risk.sale_units (sale_id, line_no, store_id, shopper_id, product_id, units, campaign_eligible, sold_at, outcome)
       SELECT platform.uuid_v7(), 1, ($1::uuid[])[1 + g % 2000], ($2::uuid[])[1 + g % 50000], ($3::uuid[])[1 + g % 500],
              1 + g % 3, true, now() - (g % 60) * interval '1 day' - (g % 1440) * interval '1 minute', 'clean'
       FROM generate_series(1, 1000000) g`,
      [stores, shoppers, catalogueIds],
    );
    await pool.query('ANALYZE risk.sale_units');
    const times: number[] = [];
    for (let i = 0; i < 40; i++) {
      const s = sale(stores[i * 7], shoppers[i * 13], [
        { productId: catalogueIds[i], quantity: 1 },
        { productId: catalogueIds[i + 1], quantity: 1 },
      ]);
      const result = await check(s);
      times.push(result.durationMs);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.ceil(times.length * 0.95) - 1]).toBeLessThan(200);
  }, 600_000);
});
