import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import { FakeSendCode, FieldCipher, identity } from '../apps/api/src/modules/identity/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const anonymousKey = `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`;
const keys = { field: Buffer.alloc(32, 11), lookup: Buffer.alloc(32, 12), token: Buffer.alloc(32, 13) };

// A phone no other test uses: +234 then 10 digits.
const newPhone = () => `+2347${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

describe.skipIf(!enabled)('identity sign-in against PostgreSQL and Redis', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const sender = new FakeSendCode();
  const users = identity({ pool, redis, keys, sendCode: sender });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const cipher = new FieldCipher(keys);
  const phoneKey = (phone: string) => cipher.lookup(phone).toString('hex');

  const call = async (
    method: string,
    path: string,
    body?: unknown,
    options: { token?: string; device?: string; key?: string } = {},
  ) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (method !== 'GET') headers['idempotency-key'] = options.key ?? randomUUID();
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    headers['x-device-id'] = options.device ?? randomUUID();
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), retryAfter: response.headers.get('retry-after') };
  };

  const signIn = async (phone: string) => {
    await redis.del(`identity:code-gap:${phoneKey(phone)}`);
    expect((await call('POST', '/v1/auth/codes', { phone })).status).toBe(202);
    const code = sender.lastCode(phone);
    const session = await call('POST', '/v1/auth/sessions', { phone, code });
    expect(session.status).toBe(201);
    return session.body as { token: string; refreshToken: string; me: { id: string } };
  };


  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module]), { logger: ['error'] });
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

  it('signs a new phone in as a shopper, once, with the phone stored only encrypted', async () => {
    const phone = newPhone();
    const sent = await call('POST', '/v1/auth/codes', { phone });
    expect(sent).toMatchObject({ status: 202, body: { sentTo: `${phone.slice(0, 7)}****${phone.slice(-3)}` } });
    const code = sender.lastCode(phone);
    expect(code).toMatch(/^[0-9]{6}$/);
    const session = await call('POST', '/v1/auth/sessions', { phone, code });
    expect(session.status).toBe(201);
    expect(session.body.me).toMatchObject({ phone, name: '', roles: ['shopper'], language: null, storeIds: [] });
    expect(session.body.expiresIn).toBe(900);

    const raw = await pool.query(
      `SELECT * FROM identity.users WHERE id = $1`,
      [session.body.me.id],
    );
    const digits = phone.slice(1);
    for (const value of Object.values(raw.rows[0])) {
      const text = Buffer.isBuffer(value) ? value.toString('latin1') : String(value);
      expect(text).not.toContain(digits);
      expect(text).not.toContain(phone.slice(4));
    }
    const events = await pool.query(
      `SELECT payload FROM identity.outbox WHERE aggregate_id = $1 AND event_type = 'user.created'`,
      [session.body.me.id],
    );
    expect(events.rows).toEqual([{ payload: { userId: session.body.me.id } }]);

    const again = await signIn(phone);
    expect(again.me.id).toBe(session.body.me.id);
    const count = await pool.query(`SELECT count(*)::int AS n FROM identity.outbox WHERE aggregate_id = $1`, [
      session.body.me.id,
    ]);
    expect(count.rows[0].n).toBe(1);
  });

  it('gives a listed staging test phone its fixed code and any other phone a random one', async () => {
    const tester = newPhone();
    const other = newPhone();
    const staging = new FakeSendCode();
    const stagingUsers = identity({ pool, redis, keys, sendCode: staging, testers: { phones: [tester], code: '135790' } });
    await stagingUsers.service.sendCode(tester, `device-${tester}`);
    await stagingUsers.service.sendCode(other, `device-${other}`);
    expect(staging.lastCode(tester)).toBe('135790');
    expect(staging.lastCode(other)).toMatch(/^[0-9]{6}$/);
  });

  it('answers GET /v1/me and saves the language for the signed-in user only', async () => {
    const session = await signIn(newPhone());
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', undefined, { token: 'v1.bad.token' })).status).toBe(401);
    const me = await call('GET', '/v1/me', undefined, { token: session.token });
    expect(me).toMatchObject({ status: 200, body: { id: session.me.id, roles: ['shopper'] } });
    expect((await call('PUT', '/v1/me/language', { language: 'English' }, { token: session.token })).status).toBe(400);
    const saved = await call('PUT', '/v1/me/language', { language: 'ha' }, { token: session.token });
    expect(saved).toMatchObject({ status: 200, body: { language: 'ha' } });
    expect((await call('PUT', '/v1/me/language', { language: 'en' })).status).toBe(401);
  });

  it('refuses a wrong code and ends the code after five tries', async () => {
    const phone = newPhone();
    await call('POST', '/v1/auth/codes', { phone });
    const code = sender.lastCode(phone) ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 1; attempt <= 5; attempt++) {
      const result = await call('POST', '/v1/auth/sessions', { phone, code: wrong });
      expect(result).toMatchObject({ status: 400, body: { error: 'wrong_code' } });
    }
    const late = await call('POST', '/v1/auth/sessions', { phone, code });
    expect(late).toMatchObject({ status: 400, body: { error: 'code_expired' } });
  });

  it('refuses a code after it expires and a code used twice', async () => {
    const phone = newPhone();
    await call('POST', '/v1/auth/codes', { phone });
    const code = sender.lastCode(phone);
    await redis.pexpire(`identity:code:${phoneKey(phone)}`, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await call('POST', '/v1/auth/sessions', { phone, code })).toMatchObject({
      status: 400, body: { error: 'code_expired' },
    });

    const other = newPhone();
    await call('POST', '/v1/auth/codes', { phone: other });
    const fresh = sender.lastCode(other);
    expect((await call('POST', '/v1/auth/sessions', { phone: other, code: fresh })).status).toBe(201);
    expect((await call('POST', '/v1/auth/sessions', { phone: other, code: fresh })).status).toBe(400);
  });

  it('limits code requests per phone and per device', async () => {
    const phone = newPhone();
    expect((await call('POST', '/v1/auth/codes', { phone })).status).toBe(202);
    const soon = await call('POST', '/v1/auth/codes', { phone });
    expect(soon).toMatchObject({ status: 429, body: { error: 'too_many_codes' } });

    for (let request = 2; request <= 5; request++) {
      await redis.del(`identity:code-gap:${phoneKey(phone)}`);
      expect((await call('POST', '/v1/auth/codes', { phone })).status).toBe(202);
    }
    await redis.del(`identity:code-gap:${phoneKey(phone)}`);
    expect((await call('POST', '/v1/auth/codes', { phone })).status).toBe(429);

    const device = randomUUID();
    for (let request = 1; request <= 10; request++) {
      expect((await call('POST', '/v1/auth/codes', { phone: newPhone() }, { device })).status).toBe(202);
    }
    expect((await call('POST', '/v1/auth/codes', { phone: newPhone() }, { device })).status).toBe(429);
  });

  it('returns the stored answer for a repeated code request without sending again', async () => {
    const phone = newPhone();
    const key = randomUUID();
    const first = await call('POST', '/v1/auth/codes', { phone }, { key });
    const code = sender.lastCode(phone);
    const second = await call('POST', '/v1/auth/codes', { phone }, { key });
    expect([first.status, second.status]).toEqual([202, 202]);
    expect(second.body).toEqual(first.body);
    expect(sender.lastCode(phone)).toBe(code);
  });

  it('refuses a badly formed phone or code', async () => {
    expect(await call('POST', '/v1/auth/codes', { phone: '08030000002' })).toMatchObject({
      status: 400, body: { error: 'invalid_phone' },
    });
    expect(await call('POST', '/v1/auth/sessions', { phone: newPhone(), code: '12' })).toMatchObject({
      status: 400, body: { error: 'wrong_code' },
    });
  });

  it('rotates refresh tokens, ends every session when one is reused, and signs out', async () => {
    const session = await signIn(newPhone());
    const renewed = await call('POST', '/v1/auth/refresh', { refreshToken: session.refreshToken });
    expect(renewed.status).toBe(201);
    expect(renewed.body.refreshToken).not.toBe(session.refreshToken);
    const reused = await call('POST', '/v1/auth/refresh', { refreshToken: session.refreshToken });
    expect(reused).toMatchObject({ status: 401, body: { error: 'signed_out' } });
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: renewed.body.refreshToken })).status).toBe(401);
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: 'unknown' })).status).toBe(401);

    const next = await signIn(newPhone());
    expect((await call('POST', '/v1/auth/sign-out', { refreshToken: next.refreshToken })).status).toBe(401);
    const out = await call('POST', '/v1/auth/sign-out', { refreshToken: next.refreshToken }, { token: next.token });
    expect(out).toMatchObject({ status: 200, body: { signedOut: true } });
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: next.refreshToken })).status).toBe(401);
  });

  it('shows memberships as roles and stores, and refuses a closed account', async () => {
    const session = await signIn(newPhone());
    const store = randomUUID();
    await pool.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
      [session.me.id, store],
    );
    const me = await call('GET', '/v1/me', undefined, { token: session.token });
    expect(me.body).toMatchObject({ roles: ['shopper', 'merchant_owner'], storeIds: [store] });

    const phone = newPhone();
    const closed = await signIn(phone);
    await pool.query(`UPDATE identity.users SET status = 'suspended' WHERE id = $1`, [closed.me.id]);
    await redis.del(`identity:code-gap:${phoneKey(phone)}`);
    await call('POST', '/v1/auth/codes', { phone });
    const refused = await call('POST', '/v1/auth/sessions', { phone, code: sender.lastCode(phone) });
    expect(refused).toMatchObject({ status: 403, body: { error: 'account_closed' } });
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: closed.refreshToken })).status).toBe(401);
  });
});
