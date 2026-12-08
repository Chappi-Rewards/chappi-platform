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
  OFFERS_SALES_SUBSCRIBER,
} from '../apps/api/src/modules/offers/index.js';
import {
  FakeSaleCodeSender,
  verification,
} from '../apps/api/src/modules/verification/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 111),
  lookup: Buffer.alloc(32, 112),
  token: Buffer.alloc(32, 113),
};
const qrKey = Buffer.alloc(32, 114);
const MINUTE = 60_000;

function newGtin(): string {
  const body = `3${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}
function newPhone(): string {
  return `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};
type SaleBody = {
  id: string;
  clientSaleId: string;
  status: string;
  verification: string | null;
  qr: { token: string; expiresAt: string } | null;
  shopperId: string | null;
  totalKobo: number;
  amountDueKobo: number;
  paymentConfirmed: boolean;
  lines: {
    productId: string;
    quantity: number;
    unitPriceKobo: number;
    lineTotalKobo: number;
  }[];
};

describe.skipIf(!enabled)('verification', () => {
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
  const codes = new FakeSaleCodeSender();
  const clock = { offset: 0 };
  const deps = {
    pool,
    qrKey,
    codes,
    roleAt,
    pricing: shops.service,
    shoppers: users.service,
    stores: shops.service,
    now: () => new Date(Date.now() + clock.offset),
  };
  const sales = verification(deps);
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
  const newUser = async () =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`,
        [Buffer.from(randomUUID())],
      )
    ).rows[0].id;
  const shopperToken = async () => {
    const id = await newUser();
    return { id, token: tokens.issue(id, ['shopper']).token };
  };

  // A shop with two barcoded products and one loose product, all priced.
  const shop = async () => {
    const gtins = [newGtin(), newGtin()];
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
    const barcoded = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = ANY($1) ORDER BY gtin',
        [gtins],
      )
    ).rows.map((r) => r.id);
    const loose = (
      await pool.query<{ id: string }>(
        `INSERT INTO catalogue.products (chappi_code, category_id, name, source)
         VALUES ('CH' || lpad((floor(random() * 1e8))::text, 8, '0'), (SELECT id FROM catalogue.categories WHERE name = 'Beverages'), 'Kunu, loose', 'merchant_photo')
         RETURNING id`,
      )
    ).rows[0].id;
    const ownerId = await newUser();
    const store = await inTransaction((c) =>
      shops.service.createStore(c, {
        ownerUserId: ownerId,
        name: 'Mama Ngozi Provisions',
        storeType: 'independent',
        shopType: 'provisions',
        city: 'abuja',
        area: 'Wuse 2',
        lat: 9.08,
        lng: 7.47,
      }),
    );
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [ownerId, store.id],
    );
    const owner = tokens.issue(ownerId, ['shopper', 'merchant_owner']).token;
    const [malt, maltBig] = barcoded;
    await call('PUT', `/v1/stores/${store.id}/offers/${malt}`, owner, {
      priceKobo: 50_000,
      stock: 20,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${maltBig}`, owner, {
      priceKobo: 80_000,
      stock: 1,
    });
    await call('PUT', `/v1/stores/${store.id}/offers/${loose}`, owner, {
      priceKobo: 20_000,
      stock: 10,
    });
    return { store, owner, ownerId, malt, maltBig, loose };
  };
  const newSale = (
    s: Awaited<ReturnType<typeof shop>>,
    extra: Record<string, unknown> = {},
  ) =>
    call('POST', `/v1/stores/${s.store.id}/sales`, s.owner, {
      clientSaleId: randomUUID(),
      lines: [
        { productId: s.malt, quantity: 2 },
        { productId: s.loose, quantity: 1 },
      ],
      paymentMethod: 'cash',
      ...extra,
    });
  const events = async (saleId: string) =>
    (
      await pool.query<{
        event_type: string;
        payload: Record<string, unknown>;
      }>(
        'SELECT event_type, payload FROM verification.outbox WHERE aggregate_id = $1 ORDER BY id',
        [saleId],
      )
    ).rows;

  beforeAll(async () => {
    await redis.connect();
    await registerSubscriber(pool, 'verification', OFFERS_SALES_SUBSCRIBER);
    app = await NestFactory.create(
      appModule([users.module, products.module, shops.module, sales.module]),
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

  it('records a sale priced from the shop offers once, however often it is sent', async () => {
    const s = await shop();
    const clientSaleId = randomUUID();
    const body = {
      clientSaleId,
      lines: [
        { productId: s.malt, quantity: 2 },
        { productId: s.loose, quantity: 1 },
      ],
      paymentMethod: 'cash',
    };
    const first = await call(
      'POST',
      `/v1/stores/${s.store.id}/sales`,
      s.owner,
      body,
    );
    expect(first.status).toBe(201);
    const sale = first.body as unknown as SaleBody;
    expect(sale).toMatchObject({
      clientSaleId,
      status: 'pending',
      verification: null,
      shopperId: null,
      totalKobo: 120_000,
      amountDueKobo: 120_000,
      paymentConfirmed: false,
    });
    expect(
      sale.lines.map((l) => [l.quantity, l.unitPriceKobo, l.lineTotalKobo]),
    ).toEqual([
      [2, 50_000, 100_000],
      [1, 20_000, 20_000],
    ]);
    expect(Date.parse(sale.qr?.expiresAt ?? '') - Date.now()).toBeGreaterThan(
      14 * MINUTE,
    );
    const again = await call(
      'POST',
      `/v1/stores/${s.store.id}/sales`,
      s.owner,
      body,
    );
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(sale.id);
    const count = await pool.query(
      'SELECT count(*)::int AS n FROM verification.sales WHERE store_id = $1',
      [s.store.id],
    );
    expect(count.rows[0].n).toBe(1);
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, s.owner)).body.qr,
    ).toEqual(sale.qr);
    expect(
      (
        (await call('GET', `/v1/stores/${s.store.id}/sales`, s.owner)).body
          .items as SaleBody[]
      ).map((x) => x.id),
    ).toEqual([sale.id]);
  });

  it('checks who records a sale and what is in it', async () => {
    const s = await shop();
    const stranger = await shopperToken();
    expect(
      (
        await call('POST', `/v1/stores/${s.store.id}/sales`, stranger.token, {
          clientSaleId: randomUUID(),
          lines: [{ productId: s.malt, quantity: 1 }],
        })
      ).status,
    ).toBe(403);
    expect((await newSale(s, { lines: [] })).body.error).toBe('invalid_sale');
    expect(
      (await newSale(s, { lines: [{ productId: s.malt, quantity: 0 }] })).body
        .error,
    ).toBe('invalid_sale');
    expect(
      (await newSale(s, { lines: [{ productId: randomUUID(), quantity: 1 }] }))
        .body.error,
    ).toBe('not_stocked');
    expect((await newSale(s, { clientSaleId: 'short' })).body.error).toBe(
      'invalid_sale',
    );
    expect((await newSale(s, { customerPhone: '0803' })).body.error).toBe(
      'invalid_phone',
    );
  });

  it('verifies a sale when the signed-in shopper claims its QR, once, and takes the stock off', async () => {
    const s = await shop();
    const sale = (await newSale(s)).body as unknown as SaleBody;
    const shopper = await shopperToken();
    const claimed = await call('POST', '/v1/sale-claims', shopper.token, {
      token: sale.qr?.token,
      payWithPoints: false,
    });
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({
      id: sale.id,
      status: 'verified',
      verification: 'qr',
      shopperId: shopper.id,
      qr: null,
    });
    const verified = (await events(sale.id)).filter(
      (e) => e.event_type === 'sale.verified',
    );
    expect(verified).toHaveLength(1);
    expect(verified[0].payload).toMatchObject({
      saleId: sale.id,
      storeId: s.store.id,
      shopperId: shopper.id,
      method: 'sale_qr',
      totalKobo: 120_000,
      paymentConfirmed: false,
      lines: [
        expect.objectContaining({
          productId: s.malt,
          quantity: 2,
          campaignEligible: true,
        }),
        expect.objectContaining({
          productId: s.loose,
          quantity: 1,
          campaignEligible: false,
          gtin: null,
        }),
      ],
    });
    // Offers takes the stock off when it reads sale.verified.
    while (await relayOnce(pool, 'verification', [shops.salesSubscriber]));
    const stock = await pool.query<{ product_id: string; stock_qty: number }>(
      'SELECT product_id, stock_qty FROM offers.offers WHERE store_id = $1',
      [s.store.id],
    );
    const left = new Map(stock.rows.map((r) => [r.product_id, r.stock_qty]));
    expect(left.get(s.malt)).toBe(18);
    expect(left.get(s.loose)).toBe(9);

    const twice = await call(
      'POST',
      '/v1/sale-claims',
      (await shopperToken()).token,
      { token: sale.qr?.token, payWithPoints: false },
    );
    expect(twice.status).toBe(409);
    expect(twice.body.error).toBe('already_claimed');
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, shopper.token)).body.status,
    ).toBe('verified');
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, (await shopperToken()).token))
        .status,
    ).toBe(404);
  });

  it('refuses a QR claimed after 15 minutes or with an altered signature', async () => {
    const s = await shop();
    clock.offset = -16 * MINUTE;
    const old = (await newSale(s)).body as unknown as SaleBody;
    clock.offset = 0;
    const shopper = await shopperToken();
    const late = await call('POST', '/v1/sale-claims', shopper.token, {
      token: old.qr?.token,
      payWithPoints: false,
    });
    expect(late.status).toBe(410);
    expect(late.body.error).toBe('qr_expired');

    const sale = (await newSale(s)).body as unknown as SaleBody;
    const token = sale.qr?.token ?? '';
    const flipped =
      token.slice(0, -2) + (token.at(-2) === 'A' ? 'B' : 'A') + token.at(-1);
    for (const bad of [
      flipped,
      `${token}x`,
      'not-a-token',
      token.replace(/\.\d+\./, `.${Math.floor(Date.now() / 1000) + 9_999}.`),
    ]) {
      const refused = await call('POST', '/v1/sale-claims', shopper.token, {
        token: bad,
        payWithPoints: false,
      });
      expect(refused.status, bad).toBe(400);
      expect(refused.body.error).toBe('invalid_qr');
    }
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, s.owner)).body.status,
    ).toBe('pending');
    expect(await events(sale.id)).toEqual([
      expect.objectContaining({ event_type: 'sale.created' }),
    ]);
    expect(
      (
        await call('POST', '/v1/sale-claims', s.owner, {
          token,
          payWithPoints: true,
        })
      ).body.error,
    ).toBe('points_payment_unavailable');
  });

  it('verifies a sale by a code sent to a shopper without the app', async () => {
    const s = await shop();
    const sale = (await newSale(s)).body as unknown as SaleBody;
    const phone = newPhone();
    const sent = await call(
      'POST',
      `/v1/sales/${sale.id}/phone-code`,
      s.owner,
      { phone },
    );
    expect(sent.status).toBe(200);
    expect(sent.body.sentTo).toBe(`${phone.slice(0, 7)}****${phone.slice(-3)}`);
    const code = codes.lastCode(phone) ?? '';
    expect(code).toMatch(/^[0-9]{4}$/);
    expect(codes.lastShop(phone)).toBe('Mama Ngozi Provisions');
    const wrong = await call(
      'POST',
      `/v1/sales/${sale.id}/phone-code/confirm`,
      s.owner,
      { code: code === '0000' ? '1111' : '0000' },
    );
    expect(wrong.body.error).toBe('wrong_code');
    expect(await events(sale.id)).toHaveLength(1);
    const confirmed = await call(
      'POST',
      `/v1/sales/${sale.id}/phone-code/confirm`,
      s.owner,
      { code },
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: 'verified',
      verification: 'phone_code',
    });
    const shopperId = confirmed.body.shopperId as string;
    // The number has an account now, so the shopper can sign in and see the points later.
    const account = await pool.query(
      'SELECT id FROM identity.users WHERE phone_hash = $1',
      [users.service.phoneHash(phone)],
    );
    expect(account.rows[0].id).toBe(shopperId);
    expect(
      (
        await call('POST', `/v1/sales/${sale.id}/phone-code/confirm`, s.owner, {
          code,
        })
      ).body.error,
    ).toBe('not_pending');
    expect(
      (await events(sale.id)).filter((e) => e.event_type === 'sale.verified'),
    ).toHaveLength(1);
  });

  it('ends a phone code after five wrong tries', async () => {
    const s = await shop();
    const sale = (await newSale(s)).body as unknown as SaleBody;
    const phone = newPhone();
    await call('POST', `/v1/sales/${sale.id}/phone-code`, s.owner, { phone });
    const code = codes.lastCode(phone) ?? '';
    const wrong = code === '0000' ? '1111' : '0000';
    for (let i = 0; i < 5; i++)
      await call('POST', `/v1/sales/${sale.id}/phone-code/confirm`, s.owner, {
        code: wrong,
      });
    expect(
      (
        await call('POST', `/v1/sales/${sale.id}/phone-code/confirm`, s.owner, {
          code,
        })
      ).body.error,
    ).toBe('code_expired');
  });

  it('verifies an offline sale only when its code is confirmed within 24 hours', async () => {
    const s = await shop();
    const phone = newPhone();
    const recent = await newSale(s, {
      recordedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      customerPhone: phone,
    });
    expect(recent.status).toBe(201);
    expect(recent.body).toMatchObject({ status: 'pending', qr: null });
    const code = codes.lastCode(phone) ?? '';
    expect(code).toMatch(/^[0-9]{4}$/);
    const confirmed = await call(
      'POST',
      `/v1/sales/${recent.body.id}/phone-code/confirm`,
      s.owner,
      { code },
    );
    expect(confirmed.body.status).toBe('verified');

    const latePhone = newPhone();
    const late = (
      await newSale(s, {
        recordedAt: new Date(Date.now() - 20 * 3_600_000).toISOString(),
        customerPhone: latePhone,
      })
    ).body;
    const lateCode = codes.lastCode(latePhone) ?? '';
    clock.offset = 5 * 3_600_000;
    expect(
      (
        await call('POST', `/v1/sales/${late.id}/phone-code/confirm`, s.owner, {
          code: lateCode,
        })
      ).body.error,
    ).toBe('code_expired');
    const ended = await inTransaction((c) => sales.service.expireOffline(c));
    expect(ended).toContain(late.id);
    expect(
      (await call('GET', `/v1/sales/${late.id}`, s.owner)).body.status,
    ).toBe('unverified');
    expect((await events(late.id as string)).map((e) => e.event_type)).toEqual([
      'sale.created',
      'sale.unverified',
    ]);
    expect(
      (
        await newSale(s, {
          recordedAt: new Date(Date.now() - 30 * 3_600_000).toISOString(),
          customerPhone: newPhone(),
        })
      ).body.error,
    ).toBe('too_old');
  });

  it('verifies by a linked payment only once Payments confirms it, and never otherwise', async () => {
    const s = await shop();
    const sale = (await newSale(s)).body as unknown as SaleBody;
    const shopper = await shopperToken();
    await expect(
      inTransaction((c) =>
        sales.service.verifyByPayment(c, sale.id, shopper.id),
      ),
    ).rejects.toThrow(/payment/);
    // The database refuses a verified sale with no claimed QR, confirmed code or payment.
    await expect(
      pool.query(
        `UPDATE verification.sales SET status = 'verified', method = 'phone_code', customer_user_id = $2, verified_at = now() WHERE id = $1`,
        [sale.id, shopper.id],
      ),
    ).rejects.toThrow(/proof/);
    await inTransaction((c) =>
      sales.service.confirmPayment(c, sale.id, 'terminal'),
    );
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, s.owner)).body,
    ).toMatchObject({ status: 'pending', paymentConfirmed: true });
    const verified = await inTransaction((c) =>
      sales.service.verifyByPayment(c, sale.id, shopper.id),
    );
    expect(verified).toMatchObject({
      status: 'verified',
      verification: 'payment',
      paymentConfirmed: true,
    });
    expect((await events(sale.id)).map((e) => e.event_type)).toEqual([
      'sale.created',
      'sale.payment_confirmed',
      'sale.verified',
    ]);
  });

  it('marks a cash sale verified by QR payment-confirmed later without changing its verification', async () => {
    const s = await shop();
    const sale = (await newSale(s)).body as unknown as SaleBody;
    const shopper = await shopperToken();
    await call('POST', '/v1/sale-claims', shopper.token, {
      token: sale.qr?.token,
      payWithPoints: false,
    });
    await inTransaction((c) =>
      sales.service.confirmPayment(c, sale.id, 'transfer'),
    );
    expect(
      (await call('GET', `/v1/sales/${sale.id}`, s.owner)).body,
    ).toMatchObject({
      status: 'verified',
      verification: 'qr',
      paymentConfirmed: true,
    });
  });

  it('takes a scan to verified in well under 2 seconds at the 95th percentile', async () => {
    const s = await shop();
    const made = await Promise.all(
      Array.from({ length: 40 }, () =>
        newSale(s, { lines: [{ productId: s.malt, quantity: 1 }] }),
      ),
    );
    const shopper = await shopperToken();
    const times: number[] = [];
    for (const sale of made) {
      const started = performance.now();
      const claimed = await call('POST', '/v1/sale-claims', shopper.token, {
        token: (sale.body as unknown as SaleBody).qr?.token,
        payWithPoints: false,
      });
      times.push(performance.now() - started);
      expect(claimed.status).toBe(200);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.ceil(times.length * 0.95) - 1]).toBeLessThan(2000);
  }, 60_000);
});
