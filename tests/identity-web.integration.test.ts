import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  FakeSendCode,
  FieldCipher,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import { signingKey } from './web-keys.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const ISSUER = 'https://auth.test/realms/chappi';
const keys = {
  field: Buffer.alloc(32, 41),
  lookup: Buffer.alloc(32, 42),
  token: Buffer.alloc(32, 43),
};
const newPhone = () =>
  `+2347${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

describe.skipIf(!enabled)('web sign-in through Keycloak', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const key = signingKey('web-1');
  const users = identity({
    pool,
    redis,
    keys,
    sendCode: new FakeSendCode(),
    web: {
      issuer: ISSUER,
      clients: ['ops-console', 'brand-hub'],
      keys: { keys: async () => [key.jwk] },
    },
  });
  const cipher = new FieldCipher(keys);
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const webToken = (
    sub: string,
    phone: string | null,
    acr: string,
    azp = 'ops-console',
  ) =>
    key.token({
      iss: ISSUER,
      sub,
      azp,
      typ: 'Bearer',
      acr,
      exp: Math.floor(Date.now() / 1000) + 300,
      ...(phone ? { phone_number: phone } : {}),
    });
  const me = async (token: string) => {
    const response = await fetch(`${base}/v1/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: response.status, body: await response.json() };
  };
  const person = async (phone: string, memberships: [string, string][]) => {
    const id = (
      await pool.query<{ id: string }>(
        'INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, $2) RETURNING id',
        [cipher.lookup(phone), cipher.encrypt(phone)],
      )
    ).rows[0].id;
    for (const [orgType, role] of memberships) {
      await pool.query(
        'INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, $2, $3, $4)',
        [id, orgType, randomUUID(), role],
      );
    }
    return id;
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

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('links a web login to the Chappi account with the same phone, once', async () => {
    const phone = newPhone();
    const id = await person(phone, [['supplier', 'supplier_admin']]);
    const sub = randomUUID();
    const first = await me(webToken(sub, phone, 'password', 'brand-hub'));
    expect(first).toMatchObject({
      status: 200,
      body: { id, phone, roles: ['distributor'] },
    });
    const linked = await pool.query(
      'SELECT keycloak_subject FROM identity.users WHERE id = $1',
      [id],
    );
    expect(linked.rows[0].keycloak_subject).toBe(sub);
    // Later tokens find the account by the Keycloak subject alone.
    expect(
      (await me(webToken(sub, null, 'password', 'brand-hub'))).body.id,
    ).toBe(id);
    // Another Keycloak login cannot take over an account already linked.
    const other = await me(
      webToken(randomUUID(), phone, 'password', 'brand-hub'),
    );
    expect(other).toMatchObject({ status: 401, body: { error: 'not_linked' } });
  });

  it('refuses a login with no Chappi account, or from a client not allowed', async () => {
    expect(
      (await me(webToken(randomUUID(), newPhone(), 'mfa'))).body.error,
    ).toBe('not_linked');
    expect((await me(webToken(randomUUID(), null, 'mfa'))).body.error).toBe(
      'not_linked',
    );
    const phone = newPhone();
    await person(phone, [['brand', 'brand_member']]);
    expect(
      (await me(webToken(randomUUID(), phone, 'password', 'supplier-portal')))
        .status,
    ).toBe(401);
  });

  it('asks ops and brand admins for the authenticator step, and no one else', async () => {
    const opsPhone = newPhone();
    const ops = await person(opsPhone, [['chappi', 'ops_support']]);
    const opsSub = randomUUID();
    expect(await me(webToken(opsSub, opsPhone, 'password'))).toMatchObject({
      status: 401,
      body: { error: 'mfa_required' },
    });
    expect(await me(webToken(opsSub, opsPhone, 'mfa'))).toMatchObject({
      status: 200,
      body: { id: ops, roles: ['ops_support'] },
    });

    const adminPhone = newPhone();
    await person(adminPhone, [['brand', 'brand_admin']]);
    expect(
      (await me(webToken(randomUUID(), adminPhone, 'password', 'brand-hub')))
        .body.error,
    ).toBe('mfa_required');

    const memberPhone = newPhone();
    await person(memberPhone, [['brand', 'brand_member']]);
    expect(
      (await me(webToken(randomUUID(), memberPhone, 'password', 'brand-hub')))
        .body.roles,
    ).toEqual(['brand']);
  });

  it('still accepts phone sign-in tokens beside web tokens', async () => {
    const id = await person(newPhone(), []);
    const token = users.authenticator['tokens'].issue(id, ['shopper']).token;
    expect((await me(token)).body).toMatchObject({ id, roles: ['shopper'] });
  });
});
