import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  FakeSendCode,
  FieldCipher,
  identity,
} from '../apps/api/src/modules/identity/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const anonymousKey = `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`;
const keys = {
  field: Buffer.alloc(32, 21),
  lookup: Buffer.alloc(32, 22),
  token: Buffer.alloc(32, 23),
};
const newPhone = () =>
  `+2347${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('shop staff, shop devices and the role guard', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const sender = new FakeSendCode();
  const users = identity({ pool, redis, keys, sendCode: sender });
  const cipher = new FieldCipher(keys);
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (
    method: string,
    path: string,
    body?: unknown,
    options: { token?: string; secret?: string } = {},
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (method !== 'GET') headers['idempotency-key'] = randomUUID();
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.secret) headers['x-device-secret'] = options.secret;
    headers['x-device-id'] = randomUUID();
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  // Signs a new phone in, gives it the memberships, and returns a token carrying them.
  const person = async (
    memberships: { orgType: string; orgId: string; role: string }[] = [],
  ) => {
    const phone = newPhone();
    await redis.del(anonymousKey);
    await redis.del(
      `identity:code-gap:${cipher.lookup(phone).toString('hex')}`,
    );
    await call('POST', '/v1/auth/codes', { phone });
    const session = await call('POST', '/v1/auth/sessions', {
      phone,
      code: sender.lastCode(phone),
    });
    const me = session.body.me as { id: string };
    for (const m of memberships) {
      await pool.query(
        `INSERT INTO identity.memberships (user_id, org_type, org_id, role, pin_hash)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          me.id,
          m.orgType,
          m.orgId,
          m.role,
          m.orgType === 'store' && m.role !== 'owner' ? Buffer.from([1]) : null,
        ],
      );
    }
    const renewed = await call('POST', '/v1/auth/refresh', {
      refreshToken: session.body.refreshToken,
    });
    return {
      id: me.id,
      phone,
      token: renewed.body.token as string,
      roles: (renewed.body.me as { roles: string[] }).roles,
    };
  };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module]), {
      logger: false,
    });
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    await redis.del(anonymousKey);
  });

  afterAll(async () => {
    if (app) await app.close();
    await redis.del(anonymousKey);
    await pool.end();
    await redis.quit();
  });

  it('lets an owner add staff, register a device, and staff sign in there with a PIN', async () => {
    const store = randomUUID();
    const owner = await person([
      { orgType: 'store', orgId: store, role: 'owner' },
    ]);
    expect(owner.roles).toEqual(['shopper', 'merchant_owner']);
    const cashierPhone = newPhone();
    const added = await call(
      'POST',
      `/v1/stores/${store}/staff`,
      { phone: cashierPhone, name: ' Hauwa ', role: 'cashier', pin: '2468' },
      { token: owner.token },
    );
    expect(added).toMatchObject({
      status: 201,
      body: { name: 'Hauwa', role: 'cashier' },
    });
    expect(added.body.phone).toBe(
      `${cashierPhone.slice(0, 7)}****${cashierPhone.slice(-3)}`,
    );
    const cashierId = added.body.userId as string;
    const again = await call(
      'POST',
      `/v1/stores/${store}/staff`,
      {
        phone: cashierPhone,
        name: 'Hauwa',
        role: 'store_manager',
        pin: '1357',
      },
      { token: owner.token },
    );
    expect(again).toMatchObject({
      status: 409,
      body: { error: 'already_staff' },
    });

    const pinRow = await pool.query(
      `SELECT pin_hash FROM identity.memberships WHERE user_id = $1`,
      [cashierId],
    );
    expect(pinRow.rows[0].pin_hash.toString('latin1')).not.toContain('2468');

    const device = await call(
      'POST',
      `/v1/stores/${store}/devices`,
      { platform: 'android' },
      { token: owner.token },
    );
    expect(device.status).toBe(201);
    const { deviceId, deviceSecret } = device.body as {
      deviceId: string;
      deviceSecret: string;
    };

    expect(
      (
        await call('GET', `/v1/devices/${deviceId}/staff`, undefined, {
          secret: 'wrong',
        })
      ).status,
    ).toBe(401);
    const shown = await call(
      'GET',
      `/v1/devices/${deviceId}/staff`,
      undefined,
      { secret: deviceSecret },
    );
    expect(shown.body).toMatchObject({
      storeId: store,
      staff: [{ userId: cashierId, name: 'Hauwa' }],
    });

    const staff = await call('POST', '/v1/auth/staff-sessions', {
      deviceId,
      deviceSecret,
      userId: cashierId,
      pin: '2468',
    });
    expect(staff.status).toBe(201);
    expect(staff.body.me).toMatchObject({
      id: cashierId,
      roles: ['merchant_staff'],
      storeIds: [store],
    });
    const me = await call('GET', '/v1/me', undefined, {
      token: staff.body.token as string,
    });
    expect(me.body).toMatchObject({
      roles: ['merchant_staff'],
      storeIds: [store],
    });

    // Refresh keeps the shop scope; removing the cashier ends it.
    const renewed = await call('POST', '/v1/auth/refresh', {
      refreshToken: staff.body.refreshToken,
    });
    expect(renewed.body.me).toMatchObject({
      roles: ['merchant_staff'],
      storeIds: [store],
    });
    expect(
      (
        await call('GET', `/v1/stores/${store}/staff`, undefined, {
          token: owner.token,
        })
      ).body.staff,
    ).toHaveLength(1);
    expect(
      (
        await call(
          'DELETE',
          `/v1/stores/${store}/staff/${cashierId}`,
          undefined,
          { token: owner.token },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call('POST', '/v1/auth/refresh', {
          refreshToken: renewed.body.refreshToken,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call(
          'DELETE',
          `/v1/stores/${store}/staff/${cashierId}`,
          undefined,
          { token: owner.token },
        )
      ).status,
    ).toBe(404);
    const events = await pool.query(
      `SELECT event_type FROM identity.outbox WHERE aggregate_id = $1 ORDER BY id`,
      [store],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual([
      'staff.added',
      'staff.removed',
    ]);
  });

  it('locks a staff PIN after five wrong tries until the owner sets a new one', async () => {
    const store = randomUUID();
    const owner = await person([
      { orgType: 'store', orgId: store, role: 'owner' },
    ]);
    const added = await call(
      'POST',
      `/v1/stores/${store}/staff`,
      { phone: newPhone(), name: 'Bala', role: 'store_manager', pin: '1111' },
      { token: owner.token },
    );
    const userId = added.body.userId as string;
    const device = (
      await call(
        'POST',
        `/v1/stores/${store}/devices`,
        { platform: 'ios' },
        { token: owner.token },
      )
    ).body;
    const attempt = (pin: string) =>
      call('POST', '/v1/auth/staff-sessions', { ...device, userId, pin });
    for (let i = 1; i <= 4; i++)
      expect((await attempt('9999')).body.error).toBe('wrong_pin');
    expect(await attempt('9999')).toMatchObject({
      status: 423,
      body: { error: 'pin_locked' },
    });
    expect((await attempt('1111')).status).toBe(423);
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${store}/staff/${userId}/pin`,
          { pin: '12' },
          { token: owner.token },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          'PUT',
          `/v1/stores/${store}/staff/${userId}/pin`,
          { pin: '2222' },
          { token: owner.token },
        )
      ).status,
    ).toBe(200);
    expect((await attempt('1111')).status).toBe(400);
    expect((await attempt('2222')).status).toBe(201);

    // A stopped device signs no one in and ends its sessions.
    const session = (await attempt('2222')).body;
    expect(
      (
        await call(
          'DELETE',
          `/v1/stores/${store}/devices/${device.deviceId}`,
          undefined,
          { token: owner.token },
        )
      ).status,
    ).toBe(200);
    expect((await attempt('2222')).status).toBe(401);
    expect(
      (
        await call('POST', '/v1/auth/refresh', {
          refreshToken: session.refreshToken,
        })
      ).status,
    ).toBe(401);
  });

  it('refuses bad staff details', async () => {
    const store = randomUUID();
    const owner = await person([
      { orgType: 'store', orgId: store, role: 'owner' },
    ]);
    const add = (fields: Record<string, unknown>) =>
      call(
        'POST',
        `/v1/stores/${store}/staff`,
        {
          phone: newPhone(),
          name: 'Ada',
          role: 'cashier',
          pin: '1234',
          ...fields,
        },
        { token: owner.token },
      );
    expect((await add({ phone: '0803' })).body.error).toBe('invalid_phone');
    expect((await add({ name: '' })).body.error).toBe('invalid_name');
    expect((await add({ role: 'owner' })).body.error).toBe('invalid_role');
    expect((await add({ pin: '12345' })).body.error).toBe('invalid_pin');
    expect(
      (
        await call(
          'POST',
          `/v1/stores/${store}/devices`,
          { platform: 'nokia' },
          { token: owner.token },
        )
      ).body.error,
    ).toBe('invalid_platform');
    expect(
      (
        await call('GET', '/v1/stores/not-a-store/staff', undefined, {
          token: owner.token,
        })
      ).status,
    ).toBe(404);
  });

  it('keeps every other role out of the owner-only routes', async () => {
    const store = randomUUID();
    const other = randomUUID();
    const owner = await person([
      { orgType: 'store', orgId: store, role: 'owner' },
    ]);
    const added = await call(
      'POST',
      `/v1/stores/${store}/staff`,
      { phone: newPhone(), name: 'Musa', role: 'cashier', pin: '4321' },
      { token: owner.token },
    );
    const device = (
      await call(
        'POST',
        `/v1/stores/${store}/devices`,
        { platform: 'android' },
        { token: owner.token },
      )
    ).body;
    const cashier = (
      await call('POST', '/v1/auth/staff-sessions', {
        ...device,
        userId: added.body.userId,
        pin: '4321',
      })
    ).body;

    const roles: Record<string, string | undefined> = {
      anonymous: undefined,
      cashier: cashier.token as string,
      'store manager': (
        await person([
          { orgType: 'store', orgId: store, role: 'store_manager' },
        ])
      ).token,
      'owner of another shop': (
        await person([{ orgType: 'store', orgId: other, role: 'owner' }])
      ).token,
      shopper: (await person()).token,
      brand: (
        await person([
          { orgType: 'brand', orgId: randomUUID(), role: 'brand_admin' },
        ])
      ).token,
      distributor: (
        await person([
          { orgType: 'supplier', orgId: randomUUID(), role: 'supplier_admin' },
        ])
      ).token,
    };
    for (const role of [
      'ops_catalogue',
      'ops_field',
      'ops_field_supervisor',
      'ops_city_manager',
      'ops_risk',
      'ops_finance',
      'ops_support',
      'ops_admin',
    ]) {
      roles[role] = (
        await person([{ orgType: 'chappi', orgId: randomUUID(), role }])
      ).token;
    }

    const staffId = added.body.userId as string;
    const routes: [string, string, unknown?][] = [
      ['GET', `/v1/stores/${store}/staff`],
      [
        'POST',
        `/v1/stores/${store}/staff`,
        { phone: newPhone(), name: 'X', role: 'cashier', pin: '1234' },
      ],
      ['PUT', `/v1/stores/${store}/staff/${staffId}/pin`, { pin: '5555' }],
      ['DELETE', `/v1/stores/${store}/staff/${staffId}`],
      ['POST', `/v1/stores/${store}/devices`, { platform: 'android' }],
      ['DELETE', `/v1/stores/${store}/devices/${device.deviceId}`],
    ];
    for (const [name, token] of Object.entries(roles)) {
      await redis.del(anonymousKey);
      for (const [method, path, body] of routes) {
        const result = await call(method, path, body, { token });
        expect([401, 403], `${name} ${method} ${path}`).toContain(
          result.status,
        );
      }
    }
    // The owner still has every route.
    for (const [method, path, body] of routes) {
      expect(
        (await call(method, path, body, { token: owner.token })).status,
        `${method} ${path}`,
      ).toBeLessThan(300);
    }
  });
});
