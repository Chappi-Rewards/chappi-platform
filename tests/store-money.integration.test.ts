import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { FakeSendCode, FieldCipher, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger, merchantLineKind } from '../apps/api/src/modules/ledger/index.js';
import { FakePaymentPartner, money } from '../apps/api/src/modules/payments/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 191), lookup: Buffer.alloc(32, 192), token: Buffer.alloc(32, 193) };
type Reply = { status: number; body: Record<string, unknown> & { error?: string } };

describe('merchant money lines', () => {
  it('names each posting on a store payable by what it was for', () => {
    expect(merchantLineKind('order_settlement', false, null)).toBe('order_payments');
    expect(merchantLineKind('fee', true, 'order_commission')).toBe('order_commission');
    expect(merchantLineKind('fee', true, 'collections')).toBe('collections_fee');
    expect(merchantLineKind('sale_rewards', true, 'rewards_fee')).toBe('rewards_fee');
    expect(merchantLineKind('sale_rewards', false, null)).toBe('points_funded');
    expect(merchantLineKind('bonus_release', false, null)).toBe('bonuses_released');
    expect(merchantLineKind('bill_purchase', false, null)).toBe('bill_purchases');
  });
});

describe.skipIf(!enabled)('store money and payout runs', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const roles = new Map<string, string>();
  const holds: { storeId: string; heldKobo: number }[] = [];
  const partner = new FakePaymentPartner(Buffer.alloc(32, 19));
  const clock = { at: new Date('2026-12-10T10:00:00+01:00') };
  const cash = money({
    pool,
    partner: Object.assign(partner, { name: `fake-${randomUUID().slice(0, 8)}` }),
    cipher: new FieldCipher(keys),
    roleAt: async (_db, caller, storeId) => roles.get(`${caller.id}:${storeId}`) ?? null,
    stores: { nameOf: async () => 'Mama Ngozi Provisions' },
    holds: async () => holds,
    ledger: books,
    now: () => clock.at,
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
  // Money owed to a store: a released campaign bonus on the day.
  const owe = (storeId: string, amountKobo: number, at: Date) =>
    inTransaction((c) =>
      books.post(c, {
        kind: 'bonus_release',
        idempotencyKey: `test-owe:${randomUUID()}`,
        entries: [
          { account: { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_bonus_held' }, amountKobo },
          { account: { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_payable' }, amountKobo: -amountKobo },
        ],
        occurredAt: at,
      }),
    );
  const store = () => {
    const storeId = randomUUID();
    const ownerId = randomUUID();
    roles.set(`${ownerId}:${storeId}`, 'owner');
    return { storeId, owner: tokens.issue(ownerId, ['merchant_owner']).token };
  };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, cash.module]), { logger: false });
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

  it('sets a payout account after the bank names it, and shows the wallet to the owner only', async () => {
    const { storeId, owner } = store();
    const banks = (await call('GET', '/v1/banks', owner)).body.items as { code: string }[];
    expect(banks.map((b) => b.code)).toContain('232');
    expect((await call('PUT', `/v1/stores/${storeId}/payout-account`, owner, { bankCode: '000', accountNumber: '0123456789' })).body.error).toBe('unknown_bank');
    expect((await call('PUT', `/v1/stores/${storeId}/payout-account`, owner, { bankCode: '232', accountNumber: '123' })).body.error).toBe('invalid_account');
    expect((await call('PUT', `/v1/stores/${storeId}/payout-account`, owner, { bankCode: '232', accountNumber: '0123450000' })).body.error).toBe('account_not_found');
    const set = await call('PUT', `/v1/stores/${storeId}/payout-account`, owner, { bankCode: '232', accountNumber: '0123456789' });
    expect(set.body).toEqual({ bankName: 'Sterling Bank', accountNumberLast4: '6789', accountName: 'TEST ACCOUNT 6789' });
    const stored = await pool.query<{ account_number_enc: Buffer }>(`SELECT account_number_enc FROM payments.payout_accounts WHERE party_id = $1`, [storeId]);
    expect(stored.rows[0].account_number_enc.toString('latin1')).not.toContain('0123456789');

    await owe(storeId, 15_000, clock.at);
    const wallet = await call('GET', `/v1/stores/${storeId}/wallet`, owner);
    expect(wallet.body).toMatchObject({
      storeId,
      dueKobo: 15_000,
      heldBonusKobo: 0,
      nextPayoutOn: '2026-12-11',
      account: { bankName: 'Sterling Bank', accountNumberLast4: '6789' },
      todayVerifiedSales: 0,
      monthFeeCapKobo: 0,
    });
    const cashier = randomUUID();
    roles.set(`${cashier}:${storeId}`, 'cashier');
    expect((await call('GET', `/v1/stores/${storeId}/wallet`, tokens.issue(cashier, ['merchant_staff']).token)).status).toBe(403);
    expect((await call('GET', `/v1/stores/${randomUUID()}/wallet`, owner)).status).toBe(404);
    const statements = (await call('GET', `/v1/stores/${storeId}/statements`, owner)).body.items as Record<string, unknown>[];
    expect(statements[0]).toMatchObject({ month: '2026-12', lines: [{ kind: 'bonuses_released', amountKobo: 15_000, count: 1 }], netPaidKobo: 15_000 });
  });

  it('builds the day run less fraud holds, sends it on the second different approval, and shows the payout', async () => {
    const paid = store();
    const held = store();
    const noAccount = store();
    for (const s of [paid, held]) await call('PUT', `/v1/stores/${s.storeId}/payout-account`, s.owner, { bankCode: '058', accountNumber: '0234567891' });
    await owe(paid.storeId, 40_000, clock.at);
    await owe(held.storeId, 10_000, clock.at);
    await owe(noAccount.storeId, 5_000, clock.at);
    holds.push({ storeId: held.storeId, heldKobo: 25_000 });

    const runId = await inTransaction((c) => cash.service.buildRun(c, '2026-12-10'));
    expect(runId).not.toBeNull();
    expect(await inTransaction((c) => cash.service.buildRun(c, '2026-12-10'))).toBeNull();
    const finance = tokens.issue(randomUUID(), ['ops_finance']).token;
    const second = tokens.issue(randomUUID(), ['ops_admin']).token;
    expect((await call('GET', '/v1/ops/payout-runs', paid.owner)).status).toBe(403);
    const runs = (await call('GET', '/v1/ops/payout-runs', finance)).body.items as Record<string, unknown>[];
    const run = runs.find((r) => r.id === runId)!;
    expect(run).toMatchObject({ forDate: '2026-12-10', status: 'awaiting_approval', heldKobo: 10_000, approvals: [] });
    expect(run.totalKobo).toBeGreaterThanOrEqual(40_000);

    const first = await call('POST', `/v1/ops/payout-runs/${runId}/approve`, finance);
    expect(first.body).toMatchObject({ status: 'awaiting_approval' });
    expect((await call('POST', `/v1/ops/payout-runs/${runId}/approve`, finance)).body.error).toBe('already_approved');
    const sent = await call('POST', `/v1/ops/payout-runs/${runId}/approve`, second);
    expect(sent.body).toMatchObject({ status: 'sent' });
    expect((sent.body.approvals as string[]).length).toBe(2);
    expect((await call('POST', `/v1/ops/payout-runs/${runId}/approve`, tokens.issue(randomUUID(), ['ops_finance']).token)).body.error).toBe('run_sent');
    expect((await call('POST', `/v1/ops/payout-runs/${randomUUID()}/approve`, finance)).status).toBe(404);

    expect((await call('GET', `/v1/stores/${paid.storeId}/wallet`, paid.owner)).body.dueKobo).toBe(0);
    expect((await call('GET', `/v1/stores/${held.storeId}/wallet`, held.owner)).body.dueKobo).toBe(10_000);
    const payouts = (await call('GET', `/v1/stores/${paid.storeId}/payouts`, paid.owner)).body;
    expect(payouts.items).toEqual([
      expect.objectContaining({ forDate: '2026-12-10', payOn: '2026-12-11', netKobo: 40_000, status: 'paid', lines: [{ kind: 'bonuses_released', amountKobo: 40_000, count: 1 }] }),
    ]);
    const payoutId = (payouts.items as { id: string }[])[0].id;
    expect((await call('GET', `/v1/payouts/${payoutId}`, paid.owner)).body).toMatchObject({ id: payoutId, bankReference: `fake-payout-${payoutId}` });
    expect((await call('GET', `/v1/payouts/${payoutId}`, held.owner)).status).toBe(404);
    expect((await call('GET', `/v1/stores/${held.storeId}/payouts`, held.owner)).body.items).toEqual([]);
  });

  it('shows ops a shopper points history and balance', async () => {
    const shopperId = randomUUID();
    await inTransaction((c) =>
      books.issuePoints(c, { shopperId, points: 250, funder: { type: 'brand', id: randomUUID() }, idempotencyKey: `test-points:${shopperId}` }),
    );
    const support = tokens.issue(randomUUID(), ['ops_support']).token;
    const history = await call('GET', `/v1/ops/shoppers/${shopperId}/points`, support);
    expect(history.body).toMatchObject({ shopperId, balance: 250, items: [expect.objectContaining({ kind: 'brand_earned', points: 250 })] });
    expect((await call('GET', `/v1/ops/shoppers/${shopperId}/points`, tokens.issue(randomUUID(), ['shopper']).token)).status).toBe(403);
    expect((await call('GET', '/v1/ops/shoppers/not-an-id/points', support)).status).toBe(404);
  });
});
