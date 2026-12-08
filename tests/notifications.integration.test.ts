import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  FieldCipher,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import {
  FakeChannel,
  NotificationsSendCode,
  NotificationsService,
  type Contact,
} from '../apps/api/src/modules/notifications/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const anonymousKey = `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`;
const keys = {
  field: Buffer.alloc(32, 51),
  lookup: Buffer.alloc(32, 52),
  token: Buffer.alloc(32, 53),
};
const newPhone = () =>
  `+2347${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

describe.skipIf(!enabled)('notifications against PostgreSQL', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const cipher = new FieldCipher(keys);
  const push = new FakeChannel('push');
  const sms = new FakeChannel('sms');
  const whatsapp = new FakeChannel('whatsapp');
  const book = new Map<string, Contact>();
  const notifications = new NotificationsService({
    pool,
    adapters: [push, sms, whatsapp],
    contacts: { contactOf: async (userId) => book.get(userId) ?? null },
    phoneKey: (phone) => cipher.lookup(phone),
  });
  const users = identity({
    pool,
    redis,
    keys,
    sendCode: new NotificationsSendCode(notifications),
  });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const deliveries = async (messageId: string) =>
    (
      await pool.query(
        `SELECT channel, provider, status, final_at IS NOT NULL AS final, error
         FROM notify.deliveries WHERE message_id = $1 ORDER BY attempted_at, id`,
        [messageId],
      )
    ).rows;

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
    for (const channel of [push, sms, whatsapp]) {
      channel.failWith = null;
      channel.delayMs = 0;
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('moves from a failing push to SMS, logging every attempt with its final status', async () => {
    const userId = randomUUID();
    const phone = newPhone();
    book.set(userId, { phone, pushTokens: ['token-1'] });
    push.failWith = 'push service down';
    const started = Date.now();
    const result = await notifications.send(
      { userId },
      'sign_in_code',
      { code: '135790' },
      ['push', 'sms'],
    );
    expect(Date.now() - started).toBeLessThan(6000);
    expect(result).toMatchObject({ status: 'sent', channel: 'sms' });
    expect(sms.sent.at(-1)).toMatchObject({
      to: { phone },
      template: 'sign_in_code',
    });
    expect(sms.sent.at(-1)?.text).toContain('135790');
    expect(await deliveries(result.messageId)).toEqual([
      {
        channel: 'push',
        provider: 'fake-push',
        status: 'failed',
        final: true,
        error: 'push service down',
      },
      {
        channel: 'sms',
        provider: 'fake-sms',
        status: 'sent',
        final: true,
        error: null,
      },
    ]);
    const stored = await pool.query(
      `SELECT data, recipient_user_id FROM notify.messages WHERE id = $1`,
      [result.messageId],
    );
    expect(stored.rows[0]).toEqual({
      data: { code: '***' },
      recipient_user_id: userId,
    });
  });

  it('gives up on a channel that does not answer in 5 seconds, and the code still lands within 6', async () => {
    const userId = randomUUID();
    book.set(userId, { phone: newPhone(), pushTokens: ['token-2'] });
    push.delayMs = 8000;
    const started = Date.now();
    const result = await notifications.send(
      { userId },
      'sign_in_code',
      { code: '112233' },
      ['push', 'sms'],
    );
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(5000);
    expect(took).toBeLessThan(6000);
    expect(result.channel).toBe('sms');
    expect((await deliveries(result.messageId))[0]).toMatchObject({
      channel: 'push',
      status: 'failed',
      error: 'no answer in 5 seconds',
    });
  }, 15000);

  it('logs a message no channel could take as failed, with a reason for each', async () => {
    const userId = randomUUID();
    book.set(userId, { phone: newPhone() });
    sms.failWith = 'route closed';
    whatsapp.failWith = 'not on WhatsApp';
    const result = await notifications.send(
      { userId },
      'sign_in_code',
      { code: '1' },
      ['push', 'sms', 'whatsapp', 'in_app'],
    );
    expect(result).toMatchObject({ status: 'failed', channel: null });
    expect(
      (await deliveries(result.messageId)).map((d) => [
        d.channel,
        d.status,
        d.error,
      ]),
    ).toEqual([
      ['push', 'failed', 'no address'],
      ['sms', 'failed', 'route closed'],
      ['whatsapp', 'failed', 'not on WhatsApp'],
      ['in_app', 'failed', 'no in_app text'],
    ]);
    const nobody = await notifications.send(
      { userId: randomUUID() },
      'sign_in_code',
      { code: '1' },
      ['sms'],
    );
    expect((await deliveries(nobody.messageId))[0]).toMatchObject({
      status: 'failed',
      error: 'no address',
    });
  });

  it('keeps the in-app message for an account, and refuses unknown templates or no channels', async () => {
    const templates = {
      hello: {
        key: 'hello',
        timeoutSeconds: 5,
        secret: [],
        bodies: { in_app: 'Hello {name}' },
      },
    };
    const inApp = new NotificationsService({
      pool,
      adapters: [],
      contacts: { contactOf: async () => null },
      phoneKey: (p) => cipher.lookup(p),
      templates,
    });
    const shown = await inApp.send(
      { userId: randomUUID() },
      'hello',
      { name: 'Aisha' },
      ['in_app'],
    );
    expect(shown).toMatchObject({ status: 'sent', channel: 'in_app' });
    const noAccount = await inApp.send(
      { phone: newPhone() },
      'hello',
      { name: 'Aisha' },
      ['in_app'],
    );
    expect((await deliveries(noAccount.messageId))[0].error).toBe('no account');
    const noAdapter = new NotificationsService({
      pool,
      adapters: [],
      contacts: { contactOf: async () => null },
      phoneKey: (p) => cipher.lookup(p),
    });
    const lost = await noAdapter.send(
      { phone: newPhone() },
      'sign_in_code',
      { code: '1' },
      ['sms'],
    );
    expect((await deliveries(lost.messageId))[0]).toMatchObject({
      provider: 'none',
      error: 'no adapter',
    });
    await expect(
      inApp.send({ phone: newPhone() }, 'nope', {}, ['sms']),
    ).rejects.toThrow('Unknown template');
    await expect(
      inApp.send({ phone: newPhone() }, 'hello', {}, []),
    ).rejects.toThrow('at least one channel');
  });

  it('sends real sign-in codes by SMS, then WhatsApp, and lets the person retry at once if both fail', async () => {
    const ask = async (phone: string) => {
      const response = await fetch(`${base}/v1/auth/codes`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          'x-device-id': randomUUID(),
        },
        body: JSON.stringify({ phone }),
      });
      return { status: response.status, body: await response.json() };
    };
    const phone = newPhone();
    sms.failWith = 'route closed';
    expect((await ask(phone)).status).toBe(202);
    const code = whatsapp.sent.at(-1)?.text.match(/[0-9]{6}/)?.[0];
    expect(code).toMatch(/^[0-9]{6}$/);
    const hashed = await pool.query(
      `SELECT count(*)::int AS n FROM notify.messages WHERE recipient_hash = $1 AND data->>'code' = '***'`,
      [cipher.lookup(phone)],
    );
    expect(hashed.rows[0].n).toBe(1);

    const other = newPhone();
    whatsapp.failWith = 'not on WhatsApp';
    expect(await ask(other)).toMatchObject({
      status: 503,
      body: { error: 'code_not_sent' },
    });
    whatsapp.failWith = null;
    expect((await ask(other)).status).toBe(202);
  });

  it('stores a phone push token once, moves it with the phone, and pushes to it', async () => {
    const signIn = async () => {
      const phone = newPhone();
      await redis.del(
        anonymousKey,
        `identity:code-gap:${cipher.lookup(phone).toString('hex')}`,
      );
      const ask = await fetch(`${base}/v1/auth/codes`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          'x-device-id': randomUUID(),
        },
        body: JSON.stringify({ phone }),
      });
      expect(ask.status).toBe(202);
      const code = sms.sent.at(-1)?.text.match(/[0-9]{6}/)?.[0];
      const session = await fetch(`${base}/v1/auth/sessions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ phone, code }),
      });
      return (await session.json()) as { token: string; me: { id: string } };
    };
    const register = (token: string, body: unknown) =>
      fetch(`${base}/v1/me/push-token`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
    const first = await signIn();
    const pushToken = `fcm-${randomUUID()}`;
    expect(
      (
        await register(first.token, {
          token: 'short',
          platform: 'android',
          app: 'shopper',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await register(first.token, {
          token: pushToken,
          platform: 'web',
          app: 'shopper',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await register(first.token, {
          token: pushToken,
          platform: 'android',
          app: 'ops',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await register(first.token, {
          token: pushToken,
          platform: 'android',
          app: 'shopper',
        })
      ).status,
    ).toBe(200);
    const raw = await pool.query(
      `SELECT push_token_enc FROM identity.devices WHERE user_id = $1`,
      [first.me.id],
    );
    expect(raw.rows[0].push_token_enc.toString('latin1')).not.toContain(
      pushToken,
    );
    expect(await users.service.contactOf(first.me.id)).toMatchObject({
      pushTokens: [pushToken],
    });

    const live = new NotificationsService({
      pool,
      adapters: [push],
      contacts: users.service,
      phoneKey: (phone) => cipher.lookup(phone),
    });
    const pushed = await live.send(
      { userId: first.me.id },
      'sign_in_code',
      { code: '777777' },
      ['push'],
    );
    expect(pushed.channel).toBe('push');
    expect(push.sent.at(-1)?.to.pushTokens).toEqual([pushToken]);

    const second = await signIn();
    expect(
      (
        await register(second.token, {
          token: pushToken,
          platform: 'ios',
          app: 'merchant',
        })
      ).status,
    ).toBe(200);
    expect(
      (await users.service.contactOf(first.me.id))?.pushTokens,
    ).toBeUndefined();
    expect((await users.service.contactOf(second.me.id))?.pushTokens).toEqual([
      pushToken,
    ]);
    expect(await users.service.contactOf(randomUUID())).toBeNull();
  });
});
