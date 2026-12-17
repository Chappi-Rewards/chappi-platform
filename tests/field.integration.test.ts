import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { catalogue, NoRegistry } from '../apps/api/src/modules/catalogue/index.js';
import { DatabasePhotoStore, field } from '../apps/api/src/modules/field/index.js';
import { FakeSendCode, identity } from '../apps/api/src/modules/identity/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { offers } from '../apps/api/src/modules/offers/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = { field: Buffer.alloc(32, 221), lookup: Buffer.alloc(32, 222), token: Buffer.alloc(32, 223) };
type Reply = { status: number; body: Record<string, unknown> & { error?: string } };
const DAY = 86_400_000;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]).toString('base64');

describe.skipIf(!enabled)('field operations', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const sender = new FakeSendCode();
  const users = identity({ pool, redis, keys, sendCode: sender });
  const books = ledger();
  const products = catalogue({ pool, registry: new NoRegistry(), stores: { nameOf: async () => null }, storeOf: async () => null, brandsOf: async () => [], ledger: books });
  const shops = offers({ pool, products: products.service, roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId) });
  const firstSales = new Map<string, { at: Date; kobo: number }>();
  const accounts = new Set<string>();
  const clock = { offset: 0 };
  const now = () => new Date(Date.now() + clock.offset);
  const ops = field({
    pool,
    photos: new DatabasePhotoStore('https://staging.test'),
    identity: users.service,
    stores: shops.service,
    sales: {
      salesSummary: async (_db, storeId) => {
        const first = firstSales.get(storeId);
        return { firstAt: first?.at ?? null, firstKobo: first?.kobo ?? null, count: first ? 1 : 0, sinceCount: first ? 1 : 0 };
      },
    },
    payoutAccount: async (_db, storeId) => accounts.has(storeId),
    distributorsIn: async (_db, city) => (city === 'abuja' ? 2 : 1),
    now,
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
  const phone = () => `+23481${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

  // A hub, a supervisor and an agent with a stocked bag and one planned shop.
  const team = async () => {
    const tag = randomUUID().slice(0, 8);
    const hub = (await pool.query<{ id: string }>(`INSERT INTO field.hubs (name, city, qr_stands, shelf_strips, door_stickers) VALUES ($1, 'kaduna', 5, 50, 1) RETURNING id`, [`Hub ${tag}`])).rows[0].id;
    const supervisorId = randomUUID();
    const agentId = randomUUID();
    await pool.query(`INSERT INTO field.people (user_id, name, kind, city, areas) VALUES ($1, 'Halima Yusuf', 'supervisor', 'kaduna', '{Barnawa}')`, [supervisorId]);
    await pool.query(
      `INSERT INTO field.people (user_id, name, kind, city, areas, supervisor_id, hub_id, monthly_target, bag_qr_stands, bag_shelf_strips, bag_door_stickers)
       VALUES ($1, 'Ibrahim Sule', 'agent', 'kaduna', '{Barnawa}', $2, $3, 30, 2, 10, 1)`,
      [agentId, supervisorId, hub],
    );
    const prospect = (
      await pool.query<{ id: string }>(
        `INSERT INTO field.prospects (agent_id, shop_name, area, landmark, planned_at, owner_name, phone_last4, source) VALUES ($1, 'Mama Joy Stores', 'Barnawa', 'By the mosque', now(), 'Joy Bako', '1234', 'field') RETURNING id`,
        [agentId],
      )
    ).rows[0].id;
    return {
      hub,
      agentId,
      supervisorId,
      prospect,
      agent: tokens.issue(agentId, ['field_agent']).token,
      supervisor: tokens.issue(supervisorId, ['field_supervisor']).token,
    };
  };
  type Team = Awaited<ReturnType<typeof team>>;
  const signInOwner = async (ownerPhone: string) => {
    await users.service.sendCode(ownerPhone, `owner-${ownerPhone}`);
    await inTransaction((c) => users.service.signIn(c, ownerPhone, sender.lastCode(ownerPhone)));
  };
  const onboard = async (t: Team, ownerPhone = phone()) => {
    const started = await call('POST', '/v1/field/onboardings', t.agent, {
      clientOnboardingId: `onboard-${randomUUID()}`,
      prospectId: t.prospect,
      shopName: 'Mama Joy Stores',
      ownerName: 'Joy Bako',
      ownerPhone,
      shopType: 'kiosk',
    });
    return { id: started.body.id as string, started, ownerPhone };
  };
  const location = { photoUrl: 'https://staging.test/photos/x.jpg', lat: 10.48, lng: 7.43, accuracyMetres: 12, landmark: 'By the mosque' };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, ops.module]), { logger: false });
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

  it('onboards a shop step by step and puts it live only when the owner, place, kit and test sale are done', async () => {
    const t = await team();
    const today = (await call('GET', '/v1/field/today', t.agent)).body;
    expect(today).toMatchObject({ agentId: t.agentId, monthlyTarget: 30, onboardedToday: 0, plan: [expect.objectContaining({ kind: 'new_shop', id: t.prospect, name: 'Mama Joy Stores' })] });
    expect((await call('GET', '/v1/field/today', t.supervisor)).status).toBe(403);
    expect((await call('POST', '/v1/field/onboardings', t.agent, { clientOnboardingId: 'short' })).body.error).toBe('invalid_onboarding');

    const { id, started, ownerPhone } = await onboard(t);
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ shopType: 'kiosk', city: 'kaduna', area: 'Barnawa', ownerSetup: { appInstalled: false, identity: 'waiting', payoutAccount: false }, storeId: null });
    expect((await call('GET', `/v1/field/prospects/${t.prospect}`, t.agent)).body.status).toBe('onboarding');
    expect((await call('POST', '/v1/field/onboardings', t.agent, { clientOnboardingId: `onboard-${randomUUID()}`, shopName: 'Again', ownerName: 'Joy', ownerPhone, shopType: 'kiosk' })).body.error).toBe('phone_in_use');
    expect((await call('POST', `/v1/field/onboardings/${id}/finish`, t.agent)).body.error).toBe('owner_setup_missing');

    expect((await call('PUT', `/v1/field/onboardings/${id}/location`, t.agent, { ...location, lat: 40 })).body.error).toBe('invalid_location');
    const placed = await call('PUT', `/v1/field/onboardings/${id}/location`, t.agent, location);
    const storeId = placed.body.storeId as string;
    expect(storeId).toMatch(/^[0-9a-f-]{36}$/);
    const store = await pool.query<{ status: string; shop_type: string }>('SELECT status, shop_type FROM offers.stores WHERE id = $1', [storeId]);
    expect(store.rows[0]).toEqual({ status: 'onboarding', shop_type: 'provisions' });

    await signInOwner(ownerPhone);
    accounts.add(storeId);
    expect((await call('GET', `/v1/field/onboardings/${id}`, t.agent)).body.ownerSetup).toEqual({ appInstalled: true, identity: 'checked', payoutAccount: true });
    expect((await call('POST', `/v1/field/onboardings/${id}/finish`, t.agent)).body.error).toBe('kit_missing');
    expect((await call('PUT', `/v1/field/onboardings/${id}/kit`, t.agent, { qrStand: true, shelfStrips: 11, doorSticker: true, productsAdded: 9 })).body.error).toBe('kit_short');
    await call('PUT', `/v1/field/onboardings/${id}/kit`, t.agent, { qrStand: true, shelfStrips: 6, doorSticker: true, productsAdded: 9 });
    expect((await call('POST', `/v1/field/onboardings/${id}/finish`, t.agent)).body.error).toBe('test_sale_missing');
    firstSales.set(storeId, { at: now(), kobo: 45_000 });
    const finished = await call('POST', `/v1/field/onboardings/${id}/finish`, t.agent);
    expect(finished.body).toMatchObject({ testSale: { status: 'received', amountKobo: 45_000 }, finishedAt: expect.any(String) });
    expect((await pool.query('SELECT status FROM offers.stores WHERE id = $1', [storeId])).rows[0].status).toBe('active');
    expect((await call('GET', '/v1/field/kit', t.agent)).body).toMatchObject({ bag: { qrStands: 1, shelfStrips: 4, doorStickers: 0 }, hubId: t.hub });
    expect((await call('POST', `/v1/field/onboardings/${id}/finish`, t.agent)).body.error).toBe('onboarding_done');
    expect((await call('GET', `/v1/field/prospects/${t.prospect}`, t.agent)).body.status).toBe('onboarded');
    expect((await call('GET', '/v1/field/today', t.agent)).body).toMatchObject({ onboardedToday: 1, onboardedThisMonth: 1, bonusEarnedKobo: 500_000, bonusPendingKobo: 0 });
  });

  it('records visits that did not onboard, kit requests, follow-ups and audits', async () => {
    const t = await team();
    expect((await call('POST', `/v1/field/prospects/${t.prospect}/outcome`, t.agent, { outcome: 'moved' })).body.error).toBe('invalid_outcome');
    expect((await call('POST', `/v1/field/prospects/${t.prospect}/outcome`, t.agent, { outcome: 'not_interested' })).body.error).toBe('reason_required');
    expect((await call('POST', `/v1/field/prospects/${t.prospect}/outcome`, t.agent, { outcome: 'owner_not_in' })).body.status).toBe('owner_not_in');
    expect((await call('POST', `/v1/field/prospects/${t.prospect}/outcome`, t.agent, { outcome: 'not_interested', reason: 'fees' })).body).toMatchObject({ status: 'not_interested', reason: 'fees' });
    expect((await call('POST', `/v1/field/prospects/${t.prospect}/outcome`, t.agent, { outcome: 'owner_not_in' })).body.error).toBe('prospect_not_interested');
    expect((await call('GET', `/v1/field/prospects/${randomUUID()}`, t.agent)).status).toBe(404);

    expect((await call('POST', '/v1/field/kit-requests', t.agent, { item: 'flags', quantity: 1 })).body.error).toBe('invalid_request');
    expect((await call('POST', '/v1/field/kit-requests', t.agent, { item: 'qrStands', quantity: 6 })).body.error).toBe('hub_short');
    expect((await call('POST', '/v1/field/kit-requests', t.agent, { item: 'qrStands', quantity: 5 })).body).toMatchObject({ item: 'qrStands', quantity: 5, status: 'requested' });
    expect((await call('POST', '/v1/field/kit-requests', t.agent, { item: 'qrStands', quantity: 1 })).body.error).toBe('hub_short');

    // A shop onboarded without a sale yet shows under no sale, with its first visit at day 7.
    const { id } = await onboard(t);
    const placed = await call('PUT', `/v1/field/onboardings/${id}/location`, t.agent, location);
    const storeId = placed.body.storeId as string;
    await pool.query(`UPDATE field.onboardings SET qr_stand = false, shelf_strips = 0, door_sticker = false, products_added = 0, finished_at = now() WHERE id = $1`, [id]);
    const follow = (await call('GET', '/v1/field/follow-ups', t.agent)).body as { noSaleYet: Record<string, unknown>[]; selling: unknown[]; bonusPendingKobo: number };
    expect(follow.noSaleYet).toEqual([expect.objectContaining({ storeId, day: 0, verifiedSales: 0, firstSaleOn: null, nextVisitOn: expect.any(String), visits: [] })]);
    expect(follow.bonusPendingKobo).toBe(500_000);
    expect((await call('POST', `/v1/field/follow-ups/${storeId}/visits`, t.agent, { actions: ['danced'] })).body.error).toBe('invalid_visit');
    expect((await call('POST', `/v1/field/follow-ups/${randomUUID()}/visits`, t.agent, { actions: ['showed_sale'] })).status).toBe(404);
    const visited = await call('POST', `/v1/field/follow-ups/${storeId}/visits`, t.agent, { actions: ['showed_sale', 'needs_support'] });
    expect(visited.body.visits).toEqual([{ on: expect.any(String), actions: ['showed_sale', 'needs_support'] }]);

    // The monthly audit pass gives the city's agents random audits.
    await pool.query(`UPDATE offers.stores SET status = 'active' WHERE id = $1`, [storeId]);
    await inTransaction((c) => ops.service.scheduleAudits(c));
    await pool.query(`INSERT INTO field.audits (store_id, agent_id, kind, due_on, month) VALUES ($1, $2, 'display_check', current_date + 3, date_trunc('month', current_date))`, [storeId, t.agentId]);
    const audits = (await call('GET', '/v1/field/audits', t.agent)).body.items as { id: string; kind: string; status: string }[];
    const audit = audits.find((a) => a.kind === 'display_check')!;
    expect(audit).toMatchObject({ status: 'due', shopName: 'Mama Joy Stores' });
    expect((await call('POST', `/v1/field/audits/${audit.id}`, t.agent, { open: true, realTraffic: true, stripsOnShelf: false, photoUrls: [], note: '' })).body.error).toBe('invalid_audit');
    const done = await call('POST', `/v1/field/audits/${audit.id}`, t.agent, { open: true, realTraffic: true, stripsOnShelf: false, photoUrls: ['https://staging.test/photos/a.jpg'], note: 'Strips missing' });
    expect(done.body).toMatchObject({ status: 'done', result: { stripsOnShelf: false } });
    expect((await call('POST', `/v1/field/audits/${audit.id}`, t.agent, { open: true, realTraffic: true, stripsOnShelf: true, photoUrls: ['x'], note: '' })).body.error).toBe('audit_done');

    const photo = await call('POST', '/v1/photos', t.agent, { contentType: 'image/jpeg', dataBase64: JPEG });
    expect(photo.status).toBe(201);
    expect(photo.body).toEqual({ url: expect.stringMatching(/^https:\/\/staging\.test\/photos\/[0-9a-f-]+\.jpg$/), bytes: 10 });
    expect((await call('POST', '/v1/photos', t.agent, { contentType: 'image/jpeg', dataBase64: Buffer.from('not a jpeg').toString('base64') })).body.error).toBe('invalid_photo');
    const stored = await ops.service.photo(pool, (photo.body.url as string).split('/').pop()!.replace('.jpg', ''));
    expect(stored?.toString('base64')).toBe(JPEG);
  });

  it('shows supervisors their team and ops each city, its hubs and its launch checklist', async () => {
    const t = await team();
    expect((await call('GET', '/v1/field/team', t.supervisor)).body).toMatchObject({ supervisorName: 'Halima Yusuf', agents: [expect.objectContaining({ id: t.agentId, name: 'Ibrahim Sule' })] });
    expect((await call('GET', `/v1/field/team/${t.agentId}`, t.supervisor)).body).toMatchObject({ supervisorName: 'Halima Yusuf', rideAlong: null });
    expect((await call('GET', `/v1/field/team/${randomUUID()}`, t.supervisor)).status).toBe(404);

    const admin = tokens.issue(randomUUID(), ['ops_admin']).token;
    const summary = (await call('GET', '/v1/ops/field?city=kaduna', admin)).body;
    expect(summary).toMatchObject({ city: 'kaduna', month: expect.stringMatching(/^\d{4}-\d{2}$/) });
    expect((summary.agents as { id: string }[]).some((a) => a.id === t.agentId)).toBe(true);
    expect((await call('GET', '/v1/ops/field?city=lagos', admin)).body.error).toBe('invalid_city');
    expect((await call('GET', `/v1/ops/field/agents/${t.agentId}`, admin)).body).toMatchObject({ city: 'kaduna', monthlyTarget: 30 });

    const tomorrow = new Date(Date.now() + DAY + 3_600_000).toISOString().slice(0, 10);
    expect((await call('POST', `/v1/ops/field/agents/${t.agentId}/ride-along`, t.supervisor, { on: '2020-01-01' })).body.error).toBe('date_passed');
    expect((await call('POST', `/v1/ops/field/agents/${t.agentId}/ride-along`, t.supervisor, { on: 'tomorrow' })).body.error).toBe('invalid_date');
    const ride = await call('POST', `/v1/ops/field/agents/${t.agentId}/ride-along`, t.supervisor, { on: tomorrow });
    expect(ride.body.rideAlong).toEqual({ on: tomorrow, supervisorName: 'Halima Yusuf' });
    const other = await team();
    expect((await call('POST', `/v1/ops/field/agents/${other.agentId}/ride-along`, t.supervisor, { on: tomorrow })).status).toBe(404);

    // A city manager sees only their own city.
    const managerId = randomUUID();
    await pool.query(`INSERT INTO field.people (user_id, name, kind, city) VALUES ($1, 'Kano Lead', 'city_manager', 'kano')`, [managerId]);
    const manager = tokens.issue(managerId, ['city_manager']).token;
    expect((await call('GET', '/v1/ops/field?city=kaduna', manager)).status).toBe(403);
    expect((await call('GET', '/v1/ops/field', manager)).body.city).toBe('kano');

    const hubs = (await call('GET', '/v1/ops/field/hubs?city=kaduna', admin)).body.items as { id: string; low: string[] }[];
    expect(hubs.find((h) => h.id === t.hub)).toMatchObject({ low: ['qrStands', 'shelfStrips', 'doorStickers'] });
    const cities = (await call('GET', '/v1/ops/cities', admin)).body.items as Record<string, unknown>[];
    expect(cities.find((c) => c.city === 'kaduna')).toMatchObject({ teamStatus: 'hired', distributorsRequired: 2, checklistTotal: 10 });

    expect((await call('POST', '/v1/ops/cities/kaduna/checklist/distributors_signed/done', admin, { note: 'Signed with two' })).body.error).toBe('launch_condition_unmet');
    expect((await call('POST', '/v1/ops/cities/lagos/checklist/kit_printed/done', admin, { note: 'Done' })).status).toBe(404);
    // Checklist items stay done, so this takes one still open in whichever city has one.
    let city = '';
    let open: { id: string; done: boolean } | undefined;
    for (const c of ['kaduna', 'kano', 'abuja']) {
      const items = (await call('GET', `/v1/ops/cities/${c}/checklist`, admin)).body.items as { id: string; done: boolean }[];
      open = items.find((i) => !i.done && i.id !== 'distributors_signed' && i.id !== 'hub_signed');
      if (open) {
        city = c;
        break;
      }
    }
    if (!open) return;
    expect((await call('POST', `/v1/ops/cities/${city}/checklist/${open.id}/done`, admin, { note: 'x' })).body.error).toBe('note_required');
    const done = await call('POST', `/v1/ops/cities/${city}/checklist/${open.id}/done`, admin, { note: 'Done this week' });
    expect((done.body.items as { id: string; done: boolean; note: string }[]).find((i) => i.id === open.id)).toMatchObject({ done: true, note: 'Done this week' });
    expect((await call('POST', `/v1/ops/cities/${city}/checklist/${open.id}/done`, admin, { note: 'Again' })).body.error).toBe('already_done');
    expect((await call('GET', '/v1/ops/cities', t.agent)).status).toBe(403);
  });
});
