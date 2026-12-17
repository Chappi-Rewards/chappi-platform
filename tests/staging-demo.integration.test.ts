import 'reflect-metadata';
import Redis from 'ioredis';
import { Pool, type PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { campaigns } from '../apps/api/src/modules/campaigns/index.js';
import { catalogue, NoRegistry } from '../apps/api/src/modules/catalogue/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { FakePaymentPartner } from '../apps/api/src/modules/payments/index.js';
import { DEMO_BRAND, DEMO_WALLET_KOBO, loadStagingDemo, stagingDemo } from '../apps/api/src/staging-demo.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 181), lookup: Buffer.alloc(32, 182), token: Buffer.alloc(32, 183) };

describe('staging demo settings', () => {
  it('needs both tester phones and is refused in production', () => {
    expect(stagingDemo({})).toBeUndefined();
    expect(stagingDemo({ STAGING_DEMO_OWNER_PHONE: '+2348030000003', STAGING_DEMO_BRAND_PHONE: '+2348030000004' })).toEqual({
      ownerPhone: '+2348030000003',
      brandPhone: '+2348030000004',
    });
    expect(() => stagingDemo({ STAGING_DEMO_OWNER_PHONE: '+2348030000003' })).toThrow(/must both/);
    expect(() => stagingDemo({ STAGING_DEMO_OWNER_PHONE: '+2348030000003', STAGING_DEMO_BRAND_PHONE: '+2348030000004', STAGING_DEMO_FIELD_PHONE: '+2348030000006' })).toThrow(/go together/);
    expect(() => stagingDemo({ STAGING_DEMO_OWNER_PHONE: '+2348030000003', STAGING_DEMO_BRAND_PHONE: '+2348030000004', NODE_ENV: 'production' })).toThrow(/production/);
  });
});

describe.skipIf(!enabled)('staging demo', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const products = catalogue({ pool, registry: new NoRegistry(), stores: { nameOf: async () => null }, storeOf: async () => null, brandsOf: async () => [], ledger: books });
  const shops = offers({ pool, products: products.service, roleAt: async () => null });
  const brands = campaigns({
    pool,
    brandsOf: async () => [],
    claims: products.claims,
    products: products.service,
    stores: shops.service,
    roleAt: async () => null,
    saleLines: async () => [],
    wallets: new FakePaymentPartner(Buffer.alloc(32, 9)),
    ledger: books,
  });
  const phone = () => `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const load = async (phones: { ownerPhone: string; brandPhone: string }) => {
    const client: PoolClient = await pool.connect();
    try {
      await client.query('BEGIN');
      const loaded = await loadStagingDemo(
        client,
        {
          userForPhone: (c, p) => users.service.userForPhone(c, p),
          createStore: (c, input) => shops.service.createStore(c, input),
          fundWallet: async (c, brandId, amountKobo, reference) => {
            await brands.service.openWallet(c, brandId);
            return brands.service.fundWallet(c, { reference: `wallet:${brandId}`, partnerRef: reference, amountKobo, paidAt: new Date(), partner: 'staging' });
          },
        },
        phones,
      );
      await client.query('COMMIT');
      return loaded;
    } finally {
      client.release();
    }
  };

  afterAll(async () => {
    await pool.end();
    await redis.quit();
  });

  it('loads shops, offers, the brand and its wallet once, however often it runs', async () => {
    const phones = { ownerPhone: phone(), brandPhone: phone(), distributorPhone: phone(), fieldPhone: phone(), opsPhone: phone() };
    await load(phones);
    const count = async () => Number((await pool.query<{ n: string }>('SELECT count(*) AS n FROM offers.stores')).rows[0].n);
    const before = await count();
    expect((await load(phones)).shops).toBe(0);
    expect(await count()).toBe(before);
    const brandId = (await pool.query<{ id: string }>('SELECT id FROM catalogue.brands WHERE name = $1', [DEMO_BRAND])).rows[0].id;
    const funded = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM campaigns.wallet_fundings WHERE brand_id = $1 AND partner_ref = 'staging-demo-opening-balance' AND amount_kobo = $2`,
      [brandId, DEMO_WALLET_KOBO],
    );
    expect(Number(funded.rows[0].n)).toBe(1);
    const claims = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM catalogue.brand_claims WHERE brand_id = $1`, [brandId]);
    expect(Number(claims.rows[0].n)).toBe(3);
    const offersPerShop = await pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM offers.offers o JOIN offers.stores s ON s.id = o.store_id
       JOIN catalogue.products p ON p.id = o.product_id WHERE s.name = 'Garki Corner Store' AND p.brand_id = $1`,
      [brandId],
    );
    expect(Number(offersPerShop.rows[0].n)).toBeGreaterThanOrEqual(3);
    const agents = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM field.people WHERE name = 'Demo Agent'`);
    expect(Number(agents.rows[0].n)).toBeGreaterThanOrEqual(1);
  });
});
