import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { credit, FakeCreditPartner, type CreditFacts } from '../apps/api/src/modules/credit/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 211), lookup: Buffer.alloc(32, 212), token: Buffer.alloc(32, 213) };
type Reply = { status: number; body: Record<string, unknown> & { error?: string } };
const DAY = 86_400_000;

describe.skipIf(!enabled)('credit rail', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const roles = new Map<string, string>();
  const facts = new Map<string, CreditFacts>();
  const suppliers = new Map<string, string[]>();
  const partner = new FakeCreditPartner();
  const lending = credit({
    pool,
    partner,
    roleAt: async (_db, caller, storeId) => roles.get(`${caller.id}:${storeId}`) ?? null,
    facts: async (_db, storeId) => facts.get(storeId)!,
    suppliersOf: async (_db, storeId) => suppliers.get(storeId) ?? [],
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
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  // A store eight months on Chappi that meets every Partner Store rule unless told otherwise.
  const store = (overrides: Partial<CreditFacts> = {}) => {
    const storeId = randomUUID();
    const ownerId = randomUUID();
    roles.set(`${ownerId}:${storeId}`, 'owner');
    facts.set(storeId, {
      openedAt: new Date(Date.now() - 240 * DAY),
      weeksWithSales: 8,
      averageMonthlySalesKobo: 342_000_000,
      averageMonthlyRedemptions: 140,
      fraudFlagBps: 40,
      orderAcceptanceBps: 9_700,
      missedConfirmations: 0,
      averageWeeklyPurchasesKobo: 42_000_000,
      openStockCreditKobo: 0,
      ...overrides,
    });
    return { storeId, owner: tokens.issue(ownerId, ['merchant_owner']).token };
  };
  const apply = (s: { storeId: string; owner: string }, body: Record<string, unknown>) =>
    call('POST', `/v1/stores/${s.storeId}/credit/applications`, s.owner, { product: 'conventional', consentToShareSalesHistory: true, ...body });

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, lending.module]), { logger: false });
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

  it('approves stock credit on consent at two weeks of purchases, once, and draws it on delivery', async () => {
    const s = store();
    const before = (await call('GET', `/v1/stores/${s.storeId}/credit`, s.owner)).body;
    expect(before).toMatchObject({ consentGiven: false, stockCredit: { status: 'not_applied', usedKobo: 0 }, repaymentCapBps: 2_000, owedKobo: 0 });
    expect((await apply(s, { type: 'stock', consentToShareSalesHistory: false })).body.error).toBe('consent_required');
    expect((await apply(s, { type: 'loan' })).body.error).toBe('invalid_application');
    expect((await apply(s, { type: 'stock', product: 'islamic' })).body.error).toBe('invalid_product');
    const approved = await apply(s, { type: 'stock', product: 'non_interest' });
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({ type: 'stock', product: 'non_interest', status: 'approved', limitKobo: 84_000_000, declineReason: null });
    expect((await apply(s, { type: 'stock' })).body.error).toBe('already_approved');

    expect(await lending.service.available(pool, s.storeId)).toBe(84_000_000);
    const restockId = randomUUID();
    await inTransaction((c) => lending.service.draw(c, { storeId: s.storeId, amountKobo: 30_000_000, restockId, supplierId: randomUUID() }));
    await inTransaction((c) => lending.service.draw(c, { storeId: s.storeId, amountKobo: 30_000_000, restockId, supplierId: randomUUID() }));
    expect(partner.payments.filter((p) => p.reference === restockId)).toHaveLength(1);
    facts.get(s.storeId)!.openStockCreditKobo = 4_000_000;
    expect(await lending.service.available(pool, s.storeId)).toBe(50_000_000);

    // A ₦500,000 payout repays at most 20% of it.
    const repaid = await inTransaction((c) => lending.service.repayFromPayout(c, { storeId: s.storeId, payoutLineId: randomUUID(), payoutKobo: 50_000_000 }));
    expect(repaid).toBe(10_000_000);
    const view = (await call('GET', `/v1/stores/${s.storeId}/credit`, s.owner)).body;
    expect(view).toMatchObject({ consentGiven: true, owedKobo: 20_000_000, stockCredit: { status: 'approved', limitKobo: 84_000_000, usedKobo: 24_000_000 } });
    expect(((await call('GET', `/v1/stores/${s.storeId}/credit/applications`, s.owner)).body.items as unknown[]).length).toBe(1);

    const stranger = tokens.issue(randomUUID(), ['merchant_owner']).token;
    expect((await call('GET', `/v1/stores/${s.storeId}/credit`, stranger)).status).toBe(404);
    const cashier = randomUUID();
    roles.set(`${cashier}:${s.storeId}`, 'cashier');
    expect((await call('GET', `/v1/stores/${s.storeId}/credit`, tokens.issue(cashier, ['merchant_staff']).token)).status).toBe(403);
  });

  it('declines stock credit with no purchases, and gives growth credit only to Partner Stores within the limit', async () => {
    const newStore = store({ averageWeeklyPurchasesKobo: 0, openedAt: new Date(Date.now() - 40 * DAY), averageMonthlyRedemptions: 3 });
    expect((await apply(newStore, { type: 'stock' })).body).toMatchObject({ status: 'declined', declineReason: 'no_purchase_history', limitKobo: null });
    const notPartner = (await call('GET', `/v1/stores/${newStore.storeId}/credit`, newStore.owner)).body as { partnerStore: { status: string; rules: { rule: string; met: boolean }[] }; growthCredit: unknown };
    expect(notPartner.partnerStore.status).toBe('not_qualified');
    expect(notPartner.partnerStore.rules.filter((r) => !r.met).map((r) => r.rule)).toEqual(['months_on_chappi', 'average_monthly_redemptions']);
    expect(notPartner.growthCredit).toMatchObject({ status: 'not_eligible', limitKobo: null });
    expect((await apply(newStore, { type: 'growth', requestedKobo: 1_000, supplierId: randomUUID() })).body.error).toBe('not_partner_store');

    const partnerStore = store();
    const supplierId = randomUUID();
    suppliers.set(partnerStore.storeId, [supplierId]);
    expect((await call('GET', `/v1/stores/${partnerStore.storeId}/credit`, partnerStore.owner)).body).toMatchObject({
      partnerStore: { status: 'partner_store' },
      growthCredit: { status: 'not_applied', limitKobo: 500_000_000 },
    });
    expect((await apply(partnerStore, { type: 'growth', requestedKobo: 1_000, supplierId: randomUUID() })).body.error).toBe('supplier_required');
    expect((await apply(partnerStore, { type: 'growth', supplierId })).body.error).toBe('amount_required');
    expect((await apply(partnerStore, { type: 'growth', requestedKobo: 600_000_000, supplierId })).body).toMatchObject({ status: 'declined', declineReason: 'above_limit', limitKobo: 500_000_000 });
    expect((await apply(partnerStore, { type: 'growth', requestedKobo: 200_000_000, supplierId })).body).toMatchObject({
      status: 'approved',
      limitKobo: 200_000_000,
      termMonths: 12,
      supplierId,
    });
    expect(await lending.service.available(pool, partnerStore.storeId)).toBe(0);
    await expect(inTransaction((c) => lending.service.draw(c, { storeId: partnerStore.storeId, amountKobo: 1, restockId: randomUUID(), supplierId }))).rejects.toThrow();
    expect(await inTransaction((c) => lending.service.repayFromPayout(c, { storeId: partnerStore.storeId, payoutLineId: randomUUID(), payoutKobo: 1_000 }))).toBe(0);
  });
});
