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
  field: Buffer.alloc(32, 31),
  lookup: Buffer.alloc(32, 32),
  token: Buffer.alloc(32, 33),
};
const newPhone = () =>
  `+2347${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)(
  'shopper profile, transaction PIN, consent and data requests',
  () => {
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
      token?: string,
    ): Promise<Reply> => {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-device-id': randomUUID(),
      };
      if (method !== 'GET') headers['idempotency-key'] = randomUUID();
      if (token) headers.authorization = `Bearer ${token}`;
      const response = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };

    const shopper = async () => {
      const phone = newPhone();
      await redis.del(
        anonymousKey,
        `identity:code-gap:${cipher.lookup(phone).toString('hex')}`,
      );
      await call('POST', '/v1/auth/codes', { phone });
      const session = await call('POST', '/v1/auth/sessions', {
        phone,
        code: sender.lastCode(phone),
      });
      return {
        id: (session.body.me as { id: string }).id,
        token: session.body.token as string,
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

    it('saves the name encrypted and a known home area', async () => {
      const { id, token } = await shopper();
      const area = (
        await pool.query(`SELECT id FROM reference.areas WHERE code = 'NG'`)
      ).rows[0].id as string;
      expect(
        (await call('PUT', '/v1/me/profile', { name: '' }, token)).body.error,
      ).toBe('invalid_name');
      expect(
        (
          await call(
            'PUT',
            '/v1/me/profile',
            { name: 'Aisha', homeAreaId: randomUUID() },
            token,
          )
        ).body.error,
      ).toBe('unknown_area');
      expect(
        (
          await call(
            'PUT',
            '/v1/me/profile',
            { name: 'Aisha', homeAreaId: 'x' },
            token,
          )
        ).body.error,
      ).toBe('unknown_area');
      const saved = await call(
        'PUT',
        '/v1/me/profile',
        { name: ' Aisha Bello ', homeAreaId: area },
        token,
      );
      expect(saved).toMatchObject({
        status: 200,
        body: { name: 'Aisha Bello', homeAreaId: area },
      });
      const raw = await pool.query(
        `SELECT name_enc FROM identity.shopper_profiles WHERE user_id = $1`,
        [id],
      );
      expect(raw.rows[0].name_enc.toString('latin1')).not.toContain('Aisha');
      const cleared = await call(
        'PUT',
        '/v1/me/profile',
        { name: 'Aisha Bello', homeAreaId: null },
        token,
      );
      expect(cleared.body.homeAreaId).toBeUndefined();
    });

    it('sets and changes the PIN, and locks it after five wrong tries even though each try fails', async () => {
      const { id, token } = await shopper();
      expect(
        (await call('GET', '/v1/me/transaction-pin', undefined, token)).body,
      ).toEqual({
        pinSet: false,
        fingerprintEnabled: false,
        lockedUntil: null,
      });
      expect(
        (await call('PUT', '/v1/me/transaction-pin', { pin: '12' }, token)).body
          .error,
      ).toBe('invalid_pin');
      expect(
        (await call('PUT', '/v1/me/transaction-pin', { pin: '1357' }, token))
          .body,
      ).toMatchObject({ pinSet: true });
      const raw = await pool.query(
        `SELECT pin_hash FROM identity.transaction_pins WHERE user_id = $1`,
        [id],
      );
      expect(raw.rows[0].pin_hash.toString('latin1')).not.toContain('1357');

      expect(
        (await call('PUT', '/v1/me/transaction-pin', { pin: '2468' }, token))
          .body.error,
      ).toBe('wrong_pin');
      expect(
        (
          await call(
            'PUT',
            '/v1/me/transaction-pin',
            { pin: '2468', currentPin: '1357' },
            token,
          )
        ).status,
      ).toBe(200);
      await expect(
        users.account.approveSpending(pool, id, { method: 'pin', pin: '2468' }),
      ).resolves.toBeUndefined();

      for (let i = 1; i <= 3; i++) {
        await expect(
          users.account.approveSpending(pool, id, {
            method: 'pin',
            pin: '0000',
          }),
        ).rejects.toMatchObject({ status: 400 });
      }
      const fifth = await call(
        'PUT',
        '/v1/me/transaction-pin',
        { pin: '1111', currentPin: '0000' },
        token,
      );
      expect(fifth.body.error).toBe('wrong_pin');
      const locked = await call(
        'PUT',
        '/v1/me/transaction-pin',
        { pin: '1111', currentPin: '0000' },
        token,
      );
      expect(locked).toMatchObject({
        status: 423,
        body: { error: 'pin_locked' },
      });
      expect(
        (await call('GET', '/v1/me/transaction-pin', undefined, token)).body
          .lockedUntil,
      ).toEqual(expect.any(String));
      await expect(
        users.account.approveSpending(pool, id, { method: 'pin', pin: '2468' }),
      ).rejects.toMatchObject({ status: 423 });
      await expect(
        users.account.approveSpending(pool, id, { method: 'fingerprint' }),
      ).rejects.toMatchObject({ status: 423 });

      await pool.query(
        `UPDATE identity.transaction_pins SET locked_until = now() - interval '1 minute' WHERE user_id = $1`,
        [id],
      );
      await expect(
        users.account.approveSpending(pool, id, { method: 'pin', pin: '2468' }),
      ).resolves.toBeUndefined();
    });

    it('switches fingerprint on only with the PIN, and approves spending with it', async () => {
      const { id, token } = await shopper();
      expect(
        (
          await call(
            'PUT',
            '/v1/me/fingerprint',
            { enabled: true, pin: '1234' },
            token,
          )
        ).status,
      ).toBe(409);
      await expect(
        users.account.approveSpending(pool, id, { method: 'pin', pin: '1234' }),
      ).rejects.toMatchObject({ status: 409 });
      await call('PUT', '/v1/me/transaction-pin', { pin: '1234' }, token);
      await expect(
        users.account.approveSpending(pool, id, { method: 'fingerprint' }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        users.account.approveSpending(pool, id, undefined),
      ).rejects.toMatchObject({ status: 400 });
      expect(
        (await call('PUT', '/v1/me/fingerprint', { enabled: 'yes' }, token))
          .body.error,
      ).toBe('invalid_setting');
      expect(
        (
          await call(
            'PUT',
            '/v1/me/fingerprint',
            { enabled: true, pin: '9999' },
            token,
          )
        ).body.error,
      ).toBe('wrong_pin');
      expect(
        (
          await call(
            'PUT',
            '/v1/me/fingerprint',
            { enabled: true, pin: '1234' },
            token,
          )
        ).body.fingerprintEnabled,
      ).toBe(true);
      await expect(
        users.account.approveSpending(pool, id, { method: 'fingerprint' }),
      ).resolves.toBeUndefined();
      expect(
        (await call('PUT', '/v1/me/fingerprint', { enabled: false }, token))
          .body.fingerprintEnabled,
      ).toBe(false);
    });

    it('keeps consent as history and tells other modules', async () => {
      const { id, token } = await shopper();
      const answer = (fields: Record<string, unknown>) =>
        call(
          'POST',
          '/v1/me/consents',
          {
            purpose: 'marketing',
            granted: true,
            policyVersion: '2026-12',
            source: 'shopper_app',
            ...fields,
          },
          token,
        );
      expect((await answer({ purpose: 'selling' })).body.error).toBe(
        'invalid_purpose',
      );
      expect((await answer({ granted: 'yes' })).body.error).toBe(
        'invalid_consent',
      );
      expect((await answer({ policyVersion: '' })).body.error).toBe(
        'invalid_policy_version',
      );
      expect((await answer({ source: 'email' })).body.error).toBe(
        'invalid_source',
      );
      expect((await answer({})).status).toBe(201);
      expect((await answer({ granted: false })).status).toBe(201);
      expect((await answer({ purpose: 'privacy' })).status).toBe(201);
      const current = await call('GET', '/v1/me/consents', undefined, token);
      expect(current.body.items).toEqual([
        expect.objectContaining({ purpose: 'marketing', granted: false }),
        expect.objectContaining({ purpose: 'privacy', granted: true }),
      ]);
      const history = await pool.query(
        `SELECT count(*)::int AS n FROM identity.consents WHERE user_id = $1`,
        [id],
      );
      expect(history.rows[0].n).toBe(3);
      const events = await pool.query(
        `SELECT payload FROM identity.outbox WHERE aggregate_id = $1 AND event_type = 'consent.changed' ORDER BY id`,
        [id],
      );
      expect(events.rows.map((r) => r.payload.granted)).toEqual([
        true,
        false,
        true,
      ]);
    });

    it('takes one open request of each kind and publishes a deletion request', async () => {
      const { id, token } = await shopper();
      expect(
        (
          await call(
            'POST',
            '/v1/me/data-requests',
            { kind: 'everything' },
            token,
          )
        ).body.error,
      ).toBe('invalid_kind');
      const deletion = await call(
        'POST',
        '/v1/me/data-requests',
        { kind: 'deletion' },
        token,
      );
      expect(deletion).toMatchObject({
        status: 201,
        body: {
          shopperId: id,
          kind: 'deletion',
          status: 'received',
          completedAt: null,
        },
      });
      expect(
        (
          await call(
            'POST',
            '/v1/me/data-requests',
            { kind: 'deletion' },
            token,
          )
        ).body.error,
      ).toBe('already_requested');
      expect(
        (await call('POST', '/v1/me/data-requests', { kind: 'access' }, token))
          .status,
      ).toBe(201);
      const events = await pool.query(
        `SELECT event_type, payload FROM identity.outbox WHERE aggregate_id = $1 AND event_type LIKE 'user.%' ORDER BY id`,
        [id],
      );
      expect(events.rows).toEqual([
        { event_type: 'user.created', payload: { userId: id } },
        {
          event_type: 'user.deletion_requested',
          payload: { userId: id, requestId: deletion.body.id },
        },
      ]);
    });

    it('keeps a shop staff session out of the shopper account', async () => {
      const store = randomUUID();
      const owner = await shopper();
      await pool.query(
        `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')`,
        [owner.id, store],
      );
      const ownerToken = users.authenticator['tokens'].issue(owner.id, [
        'shopper',
        'merchant_owner',
      ]).token;
      const added = await call(
        'POST',
        `/v1/stores/${store}/staff`,
        { phone: newPhone(), name: 'Ali', role: 'cashier', pin: '4444' },
        ownerToken,
      );
      const device = (
        await call(
          'POST',
          `/v1/stores/${store}/devices`,
          { platform: 'android' },
          ownerToken,
        )
      ).body;
      const staff = await call('POST', '/v1/auth/staff-sessions', {
        ...device,
        userId: added.body.userId,
        pin: '4444',
      });
      for (const [method, path] of [
        ['GET', '/v1/me/transaction-pin'],
        ['GET', '/v1/me/consents'],
      ]) {
        expect(
          (await call(method, path, undefined, staff.body.token as string))
            .status,
        ).toBe(403);
      }
      expect(
        (
          await call(
            'PUT',
            '/v1/me/profile',
            { name: 'X' },
            staff.body.token as string,
          )
        ).status,
      ).toBe(403);
    });
  },
);
