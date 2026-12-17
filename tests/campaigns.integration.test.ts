import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { campaigns, pickHoldout, rewardTerms } from '../apps/api/src/modules/campaigns/index.js';
import { catalogue, loadCatalogueSeed, NoRegistry } from '../apps/api/src/modules/catalogue/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { orders } from '../apps/api/src/modules/orders/index.js';
import { FakePaymentPartner, payments } from '../apps/api/src/modules/payments/index.js';
import { FakeSaleCodeSender, verification } from '../apps/api/src/modules/verification/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 171), lookup: Buffer.alloc(32, 172), token: Buffer.alloc(32, 173) };
const DAY = 86_400_000;

function newGtin(): string {
  const body = `6${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body].reverse().reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}
const lagos = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);

type Reply = { status: number; body: Record<string, unknown> & { error?: string } };

describe('campaign reward terms and the comparison group', () => {
  it('prices a buyer-day at 1.5 units and keeps rewards above the minimum share', () => {
    // 1 point and a N20 bonus a unit: N21 a unit, N31.50 a buyer-day, against the N80 buyer fee.
    expect(rewardTerms(1, 2_000)).toEqual({ rewardPerBuyerDayKobo: 3_150, rewardsShareBps: 2_825 });
    expect(rewardTerms(100, 0)).toEqual({ rewardPerBuyerDayKobo: 15_000, rewardsShareBps: 6_521 });
  });

  it('holds out a tenth of matched stores, avoiding the last group while it can', () => {
    const stores = Array.from({ length: 20 }, (_, i) => `store-${i}`);
    const first = pickHoldout('campaign-a', stores, []);
    expect(first).toHaveLength(2);
    expect(pickHoldout('campaign-a', stores, [])).toEqual(first);
    const next = pickHoldout('campaign-b', stores, first);
    expect(next.some((id) => first.includes(id))).toBe(false);
    expect(pickHoldout('campaign-c', stores.slice(0, 2), stores.slice(0, 2))).toEqual([]);
    expect(pickHoldout('campaign-d', stores.slice(0, 10), stores.slice(0, 9))).toHaveLength(1);
  });
});

describe.skipIf(!enabled)('brand campaigns', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const brandMembers = new Map<string, string[]>();
  const books = ledger();
  const products = catalogue({
    pool,
    registry: new NoRegistry(),
    stores: { nameOf: async () => null },
    storeOf: async () => null,
    brandsOf: async (caller) => brandMembers.get(caller.id) ?? [],
    ledger: books,
  });
  const roleAt = (db: Parameters<typeof users.staff.storeRole>[0], caller: Parameters<typeof users.staff.storeRole>[1], storeId: string) =>
    users.staff.storeRole(db, caller, storeId);
  const shops = offers({ pool, products: products.service, roleAt });
  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const partner = new FakePaymentPartner(Buffer.alloc(32, 12));
  // Sale lines as Verification would give them, set per test sale.
  const saleLines = new Map<string, { productId: string; quantity: number; campaignEligible: boolean }[]>();
  const brands = campaigns({
    pool,
    brandsOf: async (caller) => brandMembers.get(caller.id) ?? [],
    claims: products.claims,
    products: products.service,
    stores: shops.service,
    roleAt,
    saleLines: async (_db, saleId) => saleLines.get(saleId) ?? [],
    wallets: partner,
    ledger: books,
    now,
  });
  const sales = verification({ pool, qrKey: Buffer.alloc(32, 13), codes: new FakeSaleCodeSender(), roleAt, pricing: shops.service, shoppers: users.service, stores: shops.service, now });
  const made = orders({ pool, products: products.service, prices: shops.service, offers: shops.service, roleAt, sales: sales.service, codeKey: Buffer.alloc(32, 14), now });
  const pay = payments({
    pool,
    partner,
    orders: made.pickup,
    approve: async () => undefined,
    ledger: books,
    walletFunding: (client, notice) => brands.service.fundWallet(client, notice),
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
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  const fund = async (brandId: string, amountKobo: number, transferId = randomUUID()) => {
    // The brand sees its account (opening it) before it transfers.
    const member = [...brandMembers].find(([, ids]) => ids.includes(brandId))?.[0];
    if (member) await call('GET', '/v1/brand/wallet', tokens.issue(member, ['brand']).token);
    const notice = { reference: `wallet:${brandId}`, transferId, amountKobo, paidAt: now().toISOString() };
    const response = await fetch(`${base}/v1/payments/callbacks/fake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-chappi-signature': partner.sign(notice) },
      body: JSON.stringify(notice),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  // A brand with a claimed product, a store in Abuja that stocks it, its owner and a shopper.
  const setUp = async () => {
    const gtin = newGtin();
    const brandName = `Sunrise ${gtin}`;
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [{ name: 'Beverages' }],
        products: [{ gtin, brand: brandName, name: `${brandName} Malt`, size: '330 ml', category: 'Beverages' }],
        starterLists: {},
      }),
    );
    const brandId = (await pool.query<{ id: string }>('SELECT id FROM catalogue.brands WHERE name = $1', [brandName])).rows[0].id;
    const productId = (await pool.query<{ id: string }>('SELECT id FROM catalogue.products WHERE gtin = $1', [gtin])).rows[0].id;
    await pool.query(
      `INSERT INTO catalogue.brand_claims (brand_id, product_id, status, valid_from, valid_until, fee_transaction_id)
       VALUES ($1, $2, 'approved', current_date - 1, current_date + 365, $3)`,
      [brandId, productId, randomUUID()],
    );
    const member = randomUUID();
    brandMembers.set(member, [brandId]);
    const ownerId = (
      await pool.query<{ id: string }>(`INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, '\\x01') RETURNING id`, [Buffer.from(randomUUID())])
    ).rows[0].id;
    const shop = await inTransaction((c) =>
      shops.service.createStore(c, { ownerUserId: ownerId, name: 'Mama Ngozi Stores', storeType: 'independent', shopType: 'provisions', city: 'abuja', area: 'Wuse', lat: 9.07, lng: 7.48 }),
    );
    await pool.query(`INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`, [ownerId, shop.id]);
    await pool.query('INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, 40000, 50)', [shop.id, productId]);
    return {
      brandId,
      brandName,
      productId,
      shop,
      brand: tokens.issue(member, ['brand']).token,
      owner: tokens.issue(ownerId, ['merchant_owner']).token,
      shopperId: randomUUID(),
      shopper: tokens.issue(randomUUID(), ['shopper']).token,
    };
  };
  type World = Awaited<ReturnType<typeof setUp>>;
  const newCampaign = (w: World, overrides: Record<string, unknown> = {}) => ({
    clientCampaignId: `brand-${randomUUID()}`,
    name: 'Malt month',
    type: 'points_on_purchase',
    productIds: [w.productId],
    cities: ['abuja'],
    startsOn: lagos(now()),
    endsOn: lagos(new Date(now().getTime() + 30 * DAY)),
    shopperPointsPerUnit: 100,
    merchantBonusPerUnitKobo: 5_000,
    budgetKobo: 10_000_000,
    ...overrides,
  });
  // Created, certified, funded and launched, with the store joined.
  const running = async (w: World, overrides: Record<string, unknown> = {}) => {
    const created = await call('POST', '/v1/campaigns', w.brand, newCampaign(w, overrides));
    const id = created.body.id as string;
    await call('POST', `/v1/campaigns/${id}/certificate`, w.brand, { certificateNumber: 'FCCPC/2026/0042' });
    await fund(w.brandId, (created.body.budgetKobo as number) + 25_000_000);
    const launched = await call('POST', `/v1/campaigns/${id}/launch`, w.brand);
    expect(launched.body).toMatchObject({ status: 'live' });
    expect((await call('POST', `/v1/stores/${w.shop.id}/campaigns/${id}/join`, w.owner)).status).toBe(200);
    return id;
  };
  const sell = async (w: World, quantity: number, shopperId = w.shopperId) => {
    const saleId = randomUUID();
    saleLines.set(saleId, [{ productId: w.productId, quantity, campaignEligible: true }]);
    const points = await inTransaction((c) => brands.service.rewardSale(c, { saleId, storeId: w.shop.id, shopperId, soldAt: now().toISOString() }));
    return { saleId, points };
  };
  const held = (storeId: string) => books.balance(pool, { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_bonus_held' });
  const payable = (storeId: string) => books.balance(pool, { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_payable' });

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, products.module, shops.module, pay.module, brands.module]), { logger: false });
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    clock.offset = 0;
    await redis.del(`gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`);
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('sets up a campaign only on claimed products with fair rewards, and launches it once certified and funded', async () => {
    const w = await setUp();
    const other = await setUp();
    const refused = async (overrides: Record<string, unknown>) => (await call('POST', '/v1/campaigns', w.brand, newCampaign(w, overrides))).body.error;
    expect(await refused({ productIds: [other.productId] })).toBe('unclaimed_product');
    expect(await refused({ shopperPointsPerUnit: 1, merchantBonusPerUnitKobo: 0 })).toBe('rewards_too_low');
    expect(await refused({ cities: ['lagos'] })).toBe('invalid_cities');
    expect(await refused({ startsOn: '2020-01-01' })).toBe('invalid_dates');
    expect(await refused({ type: 'bundle' })).toBe('type_not_available');
    expect((await call('POST', '/v1/campaigns', w.shopper, newCampaign(w))).status).toBe(403);

    const input = newCampaign(w);
    const created = await call('POST', '/v1/campaigns', w.brand, input);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      brandId: w.brandId,
      brandName: w.brandName,
      status: 'draft',
      setupFeeKobo: 25_000_000,
      fccpcCertificate: null,
      spentKobo: 0,
      refundedKobo: null,
      forecast: { matchedStores: 1, rewardPerBuyerDayKobo: 22_500, rewardsShareBps: 7_377, expectedBuyerDays: 327 },
    });
    const again = await call('POST', '/v1/campaigns', w.brand, input);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(created.body.id);
    const id = created.body.id as string;
    expect((await call('GET', `/v1/campaigns/${id}`, other.brand)).status).toBe(404);
    expect((await call('GET', '/v1/campaigns', w.brand)).body.items).toHaveLength(1);

    expect((await call('POST', `/v1/campaigns/${id}/launch`, w.brand)).body.error).toBe('certificate_required');
    expect((await call('POST', `/v1/campaigns/${id}/certificate`, w.brand, { certificateNumber: 'x' })).body.error).toBe('invalid_certificate');
    expect((await call('POST', `/v1/campaigns/${id}/certificate`, w.brand, { certificateNumber: 'FCCPC/2026/0042' })).body.fccpcCertificate).toBe('FCCPC/2026/0042');
    expect((await call('POST', `/v1/campaigns/${id}/launch`, w.brand)).body.error).toBe('wallet_too_low');

    // The brand transfers into its standing wallet account; a repeated notice counts once.
    const wallet = await call('GET', '/v1/brand/wallet', w.brand);
    expect(wallet.body).toMatchObject({ brandId: w.brandId, bankName: 'Sterling Bank', balanceKobo: 0, committedKobo: 0 });
    expect(wallet.body.accountNumber).toMatch(/^\d{10}$/);
    const transferId = randomUUID();
    expect((await fund(w.brandId, 40_000_000, transferId)).body).toEqual({ recorded: true });
    expect((await fund(w.brandId, 40_000_000, transferId)).body).toEqual({ recorded: false });
    expect((await fund(randomUUID(), 1_000)).status).toBe(404);
    expect((await call('GET', '/v1/brand/wallet', w.brand)).body.balanceKobo).toBe(40_000_000);

    const launched = await call('POST', `/v1/campaigns/${id}/launch`, w.brand);
    expect(launched.status).toBe(200);
    expect(launched.body.status).toBe('live');
    expect((await call('GET', '/v1/brand/wallet', w.brand)).body).toMatchObject({ balanceKobo: 5_000_000, committedKobo: 10_000_000 });
    expect((await call('POST', `/v1/campaigns/${id}/launch`, w.brand)).body.error).toBe('campaign_live');
    expect((await call('POST', `/v1/campaigns/${id}/resume`, w.brand)).body.error).toBe('campaign_live');
    expect((await call('POST', `/v1/campaigns/${id}/pause`, w.brand)).body.status).toBe('paused');
    expect((await call('POST', `/v1/campaigns/${id}/resume`, w.brand)).body.status).toBe('live');
    const events = await pool.query<{ event_type: string }>(`SELECT event_type FROM campaigns.outbox WHERE aggregate_id = $1 ORDER BY id`, [id]);
    expect(events.rows.map((e) => e.event_type)).toEqual([
      'campaign.created',
      'campaign.certificate_added',
      'campaign.launched',
      'campaign.live',
      'campaign.paused',
      'campaign.resumed',
    ]);

    // A draft that never ran ends with nothing to release.
    const draft = await call('POST', '/v1/campaigns', w.brand, newCampaign(w));
    expect((await call('POST', `/v1/campaigns/${draft.body.id}/end`, w.brand)).body).toMatchObject({ status: 'ended', refundedKobo: 0 });
  });

  it('lets a matched store join, shows the offer to shoppers, and rewards cleared sales within the limits', async () => {
    const w = await setUp();
    const created = await call('POST', '/v1/campaigns', w.brand, newCampaign(w));
    const id = created.body.id as string;
    expect((await call('GET', `/v1/stores/${w.shop.id}/campaigns`, w.owner)).body.items).toEqual([]);
    await call('POST', `/v1/campaigns/${id}/certificate`, w.brand, { certificateNumber: 'FCCPC/2026/0042' });
    await fund(w.brandId, 35_000_000);
    await call('POST', `/v1/campaigns/${id}/launch`, w.brand);
    const listed = await call('GET', `/v1/stores/${w.shop.id}/campaigns`, w.owner);
    expect(listed.body.items).toEqual([expect.objectContaining({ campaignId: id, joined: false, status: 'live', unitsSold: 0 })]);
    const stranger = tokens.issue(randomUUID(), ['merchant_owner']).token;
    expect((await call('GET', `/v1/stores/${w.shop.id}/campaigns`, stranger)).status).toBe(403);
    expect((await call('POST', `/v1/stores/${w.shop.id}/campaigns/${id}/join`, stranger)).status).toBe(403);
    expect((await call('GET', '/v1/offers', w.shopper)).body.items).not.toContainEqual(expect.objectContaining({ campaignId: id }));
    const joined = await call('POST', `/v1/stores/${w.shop.id}/campaigns/${id}/join`, w.owner);
    expect(joined.body).toMatchObject({ campaignId: id, joined: true });
    const offersNow = (await call('GET', '/v1/offers', w.shopper)).body.items as Record<string, unknown>[];
    expect(offersNow.find((o) => o.campaignId === id)).toMatchObject({ storeIds: [w.shop.id], shopperPointsPerUnit: 100, brandName: w.brandName });

    // Five bought, three rewarded today (the daily limit): 300 points, N150 held, one N80 fee.
    const first = await sell(w, 5);
    expect(first.points).toBe(300);
    expect(await books.pointsOf(pool, w.shopperId)).toBe(300);
    expect(await held(w.shop.id)).toBe(-15_000);
    expect((await sell(w, 2)).points).toBe(0);
    let campaign = (await call('GET', `/v1/campaigns/${id}`, w.brand)).body;
    expect(campaign.spentKobo).toBe(30_000 + 15_000 + 8_000);
    // Replaying the same sale rewards nothing more.
    expect(await inTransaction((c) => brands.service.rewardSale(c, { saleId: first.saleId, storeId: w.shop.id, shopperId: w.shopperId, soldAt: now().toISOString() }))).toBe(0);
    // A sale with no shopper, or no campaign product, earns nothing.
    expect(await inTransaction((c) => brands.service.rewardSale(c, { saleId: randomUUID(), storeId: w.shop.id, shopperId: null, soldAt: now().toISOString() }))).toBe(0);

    // The next day: a new buyer-day and fee.
    clock.offset = DAY;
    expect((await sell(w, 1)).points).toBe(100);
    campaign = (await call('GET', `/v1/campaigns/${id}`, w.brand)).body;
    expect(campaign.spentKobo).toBe(53_000 + 10_000 + 5_000 + 8_000);
    const store = (await call('GET', `/v1/stores/${w.shop.id}/campaigns`, w.owner)).body.items as Record<string, unknown>[];
    expect(store[0]).toMatchObject({ unitsSold: 4, bonusEarnedKobo: 20_000, bonusHeldKobo: 20_000 });

    // After the hold, the bonus moves to the store's payable.
    const before = await payable(w.shop.id);
    clock.offset = 9 * DAY;
    expect(await inTransaction((c) => brands.service.releaseBonuses(c))).toBeGreaterThanOrEqual(2);
    expect(await held(w.shop.id)).toBe(0);
    expect((await payable(w.shop.id)) - before).toBe(-20_000);

    // Results stay withheld below the privacy minimum; money figures are the brand's own.
    const results = (await call('GET', `/v1/campaigns/${id}/results`, w.brand)).body;
    expect(results).toMatchObject({
      total: { suppressed: true, shoppers: null },
      newShoppers: null,
      storesJoined: 1,
      shopperRewardsKobo: 40_000,
      merchantBonusesKobo: 20_000,
      buyerFeesKobo: 16_000,
      spentKobo: 76_000,
      remainingKobo: 10_000_000 - 76_000,
      costPerBuyerDayKobo: null,
    });
    expect((await call('GET', `/v1/campaigns/${id}/results`, w.owner)).status).toBe(403);

    // Ending releases the unspent budget back to the brand's free balance.
    const ended = await call('POST', `/v1/campaigns/${id}/end`, w.brand);
    expect(ended.body).toMatchObject({ status: 'ended', refundedKobo: 10_000_000 - 76_000 });
    expect((await call('GET', '/v1/brand/wallet', w.brand)).body).toMatchObject({ committedKobo: 0, balanceKobo: 10_000_000 - 76_000 });
    expect((await sell(w, 1, randomUUID())).points).toBe(0);
    expect((await call('POST', `/v1/stores/${w.shop.id}/campaigns/${id}/join`, w.owner)).body.error).toBe('campaign_ended');
  });

  it('claws back held bonuses, exhausts a spent budget, and keeps held-out stores out', async () => {
    const w = await setUp();
    // Budget for one buyer-day of three units: 300 + 150 + 80 naira.
    const id = await running(w, { budgetKobo: 53_000 });
    const first = await sell(w, 3);
    expect(first.points).toBe(300);
    expect(await inTransaction((c) => brands.service.clawBack(c, first.saleId, 'Sale reversed'))).toBe(1);
    expect(await held(w.shop.id)).toBe(0);
    let campaign = (await call('GET', `/v1/campaigns/${id}`, w.brand)).body;
    expect(campaign.spentKobo).toBe(38_000);
    expect(await inTransaction((c) => brands.service.clawBack(c, first.saleId, 'Again'))).toBe(0);
    // Another shopper's purchase costs more than is left: the campaign is exhausted.
    expect((await sell(w, 3, randomUUID())).points).toBe(0);
    campaign = (await call('GET', `/v1/campaigns/${id}`, w.brand)).body;
    expect(campaign).toMatchObject({ status: 'exhausted', refundedKobo: 15_000 });
    expect((await call('POST', `/v1/campaigns/${id}/pause`, w.brand)).body.error).toBe('campaign_exhausted');

    // A store in the comparison group cannot join.
    const second = await call('POST', '/v1/campaigns', w.brand, newCampaign(w));
    const secondId = second.body.id as string;
    await call('POST', `/v1/campaigns/${secondId}/certificate`, w.brand, { certificateNumber: 'FCCPC/2026/0043' });
    await fund(w.brandId, 40_000_000);
    await call('POST', `/v1/campaigns/${secondId}/launch`, w.brand);
    await pool.query('INSERT INTO campaigns.holdouts (campaign_id, store_id) VALUES ($1, $2)', [secondId, w.shop.id]);
    expect((await call('POST', `/v1/stores/${w.shop.id}/campaigns/${secondId}/join`, w.owner)).body.error).toBe('in_holdout');
    expect((await call('GET', `/v1/stores/${w.shop.id}/campaigns`, w.owner)).body.items).toEqual([
      expect.objectContaining({ campaignId: id, status: 'exhausted', joined: true }),
    ]);
  });

  it('goes live and ends on its dates through the worker', async () => {
    const w = await setUp();
    const tomorrow = lagos(new Date(now().getTime() + DAY));
    const created = await call('POST', '/v1/campaigns', w.brand, newCampaign(w, { startsOn: tomorrow, endsOn: lagos(new Date(now().getTime() + 3 * DAY)) }));
    const id = created.body.id as string;
    await call('POST', `/v1/campaigns/${id}/certificate`, w.brand, { certificateNumber: 'FCCPC/2026/0044' });
    await fund(w.brandId, 35_000_000);
    expect((await call('POST', `/v1/campaigns/${id}/launch`, w.brand)).body.status).toBe('scheduled');
    expect((await call('POST', `/v1/stores/${w.shop.id}/campaigns/${id}/join`, w.owner)).body.status).toBe('scheduled');
    expect((await sell(w, 1)).points).toBe(0);
    clock.offset = DAY + 60_000;
    expect((await call('GET', `/v1/campaigns/${id}`, w.brand)).body.status).toBe('live');
    await inTransaction((c) => brands.service.settleAll(c));
    expect((await pool.query('SELECT status FROM campaigns.campaigns WHERE id = $1', [id])).rows[0].status).toBe('live');
    expect((await sell(w, 1)).points).toBe(100);
    clock.offset = 5 * DAY;
    expect((await call('GET', `/v1/campaigns/${id}`, w.brand)).body).toMatchObject({ status: 'ended', refundedKobo: 10_000_000 - 23_000 });
    await inTransaction((c) => brands.service.settleAll(c));
    expect((await pool.query('SELECT status, refunded_kobo FROM campaigns.campaigns WHERE id = $1', [id])).rows[0]).toEqual({
      status: 'ended',
      refunded_kobo: String(10_000_000 - 23_000),
    });
  });
});
