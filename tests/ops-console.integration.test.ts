import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { catalogue, NoRegistry } from '../apps/api/src/modules/catalogue/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';
import { ops } from '../apps/api/src/modules/ops/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 231), lookup: Buffer.alloc(32, 232), token: Buffer.alloc(32, 233) };
type Reply = { status: number; body: Record<string, unknown> & { error?: string } };

describe.skipIf(!enabled)('ops console', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const books = ledger();
  const products = catalogue({ pool, registry: new NoRegistry(), stores: { nameOf: async () => null }, storeOf: async () => null, brandsOf: async () => [], ledger: books });
  const shops = offers({ pool, products: products.service, roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId) });
  const cases = new Map<string, string[]>();
  const consoleOps = ops({
    pool,
    people: users.service,
    requests: users.account,
    stores: shops.service,
    money: books,
    pointsOf: (db, id) => books.pointsOf(db, id),
    creditOwed: async () => 12_000,
    openCases: async (_db, storeId) => cases.get(storeId) ?? [],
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
    } finally {
      client.release();
    }
  };
  const phone = () => `+23482${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, consoleOps.module]), { logger: false });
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

  it('finds merchants, keeps notes, and suspends and reinstates them with a reason in the audit log', async () => {
    const ownerPhone = phone();
    const tag = randomUUID().slice(0, 6);
    const ownerId = await inTransaction((c) => users.service.userForPhone(c, ownerPhone));
    const store = await inTransaction((c) =>
      shops.service.createStore(c, { ownerUserId: ownerId, name: `Sabon Gari ${tag}`, storeType: 'independent', shopType: 'provisions', city: 'kano', area: 'Sabon Gari', landmark: 'Off Enugu Road', lat: 12.01, lng: 8.53 }),
    );
    cases.set(store.id, [randomUUID()]);
    const support = tokens.issue(randomUUID(), ['ops_support']).token;
    const fraud = tokens.issue(randomUUID(), ['ops_fraud']).token;
    const admin = tokens.issue(randomUUID(), ['ops_admin']).token;

    const listed = (await call('GET', `/v1/ops/merchants?q=${tag}&city=kano`, support)).body;
    expect(listed.items).toEqual([
      expect.objectContaining({ storeId: store.id, phoneLast4: ownerPhone.slice(-4), city: 'kano', status: 'active', identityStatus: 'pending', openCases: 1, plan: 'basic' }),
    ]);
    expect((await call('GET', '/v1/ops/merchants', tokens.issue(randomUUID(), ['merchant_owner']).token)).status).toBe(403);
    const profile = (await call('GET', `/v1/ops/merchants/${store.id}`, support)).body;
    expect(profile).toMatchObject({ landmark: 'Off Enugu Road', creditOwedKobo: 12_000, notes: [], monthFeeCapKobo: 0 });
    expect((await call('GET', `/v1/ops/merchants/${randomUUID()}`, support)).status).toBe(404);

    expect((await call('POST', `/v1/ops/merchants/${store.id}/notes`, support, { note: 'x' })).body.error).toBe('note_required');
    const noted = await call('POST', `/v1/ops/merchants/${store.id}/notes`, support, { note: 'Called the owner about stock checks' });
    expect(noted.body.notes).toEqual([{ text: 'Called the owner about stock checks', authorName: 'Chappi ops', at: expect.any(String) }]);

    expect((await call('POST', `/v1/ops/merchants/${store.id}/status`, support, { status: 'suspended', note: 'Fraud' })).status).toBe(403);
    expect((await call('POST', `/v1/ops/merchants/${store.id}/status`, fraud, { status: 'closed', note: 'Gone' })).body.error).toBe('invalid_status');
    const suspended = await call('POST', `/v1/ops/merchants/${store.id}/status`, fraud, { status: 'suspended', note: 'Same shopper twenty times today' });
    expect((suspended.body.merchant as { status: string }).status).toBe('suspended');
    expect((await pool.query('SELECT status FROM offers.stores WHERE id = $1', [store.id])).rows[0].status).toBe('suspended');
    expect((await call('POST', `/v1/ops/merchants/${store.id}/status`, fraud, { status: 'suspended', note: 'Again' })).body.error).toBe('already_suspended');
    expect(((await call('POST', `/v1/ops/merchants/${store.id}/status`, admin, { status: 'active', note: 'Case cleared' })).body.merchant as { status: string }).status).toBe('active');

    const log = (await call('GET', '/v1/ops/audit-log?limit=10', admin)).body.items as { action: string; target: string; detail: string }[];
    expect(log.slice(0, 3).map((e) => e.action)).toEqual(['merchant.reinstate', 'merchant.suspend', 'merchant.note']);
    expect(log[1]).toMatchObject({ target: `stores:${store.id}`, detail: 'Same shopper twenty times today' });
    expect((await call('GET', '/v1/ops/audit-log', support)).status).toBe(403);
  });

  it('finds a shopper by phone, completes data requests and shows the settings in force', async () => {
    const shopperPhone = phone();
    const shopperId = await inTransaction((c) => users.service.userForPhone(c, shopperPhone));
    const support = tokens.issue(randomUUID(), ['ops_support']).token;
    expect((await call('GET', '/v1/ops/shoppers?phone=123', support)).body.error).toBe('invalid_phone');
    expect((await call('GET', `/v1/ops/shoppers?phone=0${shopperPhone.slice(4)}`, support)).body.items).toEqual([
      { shopperId, name: '', phoneLast4: shopperPhone.slice(-4), points: 0, language: null, joinedOn: expect.any(String) },
    ]);
    expect((await call('GET', '/v1/ops/shoppers?phone=%2B2348099999999', support)).body.items).toEqual([]);

    const requested = await inTransaction((c) => users.account.requestData(c, shopperId, 'access'));
    const open = (await call('GET', '/v1/ops/data-requests', support)).body.items as { id: string; status: string }[];
    expect(open.find((r) => r.id === requested.id)).toMatchObject({ status: 'received', shopperId });
    expect((await call('POST', `/v1/ops/data-requests/${requested.id}/complete`, support, { note: 'no' })).body.error).toBe('note_required');
    const done = await call('POST', `/v1/ops/data-requests/${requested.id}/complete`, support, { note: 'Sent the export by SMS link' });
    expect(done.body).toMatchObject({ status: 'completed', note: 'Sent the export by SMS link', completedAt: expect.any(String) });
    expect((await call('POST', `/v1/ops/data-requests/${requested.id}/complete`, support, { note: 'Again please' })).body.error).toBe('already_completed');
    expect((await call('POST', `/v1/ops/data-requests/${randomUUID()}/complete`, support, { note: 'Nothing here' })).status).toBe(404);

    const settings = (await call('GET', '/v1/ops/settings', support)).body as { params: { name: string; value: unknown }[]; roles: { role: string; canDo: string[] }[] };
    expect(settings.params).toContainEqual({ name: 'RESTOCK_ROUTING_FEE_BPS', value: 100 });
    expect(settings.roles.map((r) => r.role)).toEqual(['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin']);
    expect(settings.roles.find((r) => r.role === 'ops_finance')!.canDo).toContain('approve_payout_runs');
  });
});
