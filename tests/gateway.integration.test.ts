import 'reflect-metadata';
import { Body, Controller, Get, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureGateway } from '../apps/api/src/app.js';
import { Public, type Authenticator } from '../apps/api/src/gateway.js';
import { currentTransaction } from '../apps/api/src/idempotency.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const caller = randomUUID();
const rateCaller = randomUUID();
const schema = `gateway_test_${randomUUID().replaceAll('-', '')}`;
const anonymousKey = (ip: string) =>
  `gateway:rate:${createHash('sha256').update(`ip:${ip}`).digest('hex')}`;
let writes = 0;
let failNextWrite = false;

@Controller()
class TestController {
  @Get('public')
  @Public()
  read() {
    return { ok: true };
  }

  @Get('address')
  @Public()
  address(@Req() request: { ip: string }) {
    return { ip: request.ip };
  }

  @Post('write')
  async write(@Body() body: { value: string }) {
    await currentTransaction().query(
      `INSERT INTO ${schema}.writes(value) VALUES ($1)`,
      [body.value],
    );
    writes++;
    if (failNextWrite) {
      failNextWrite = false;
      throw new Error('test failure');
    }
    return { value: body.value };
  }
}

@Module({ controllers: [TestController] })
class TestModule {}

describe.skipIf(!enabled)('PostgreSQL and Redis integration', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let trustedApp: Awaited<ReturnType<typeof NestFactory.create>>;
  let untrustedApp: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;
  let trustedBase: string;
  let untrustedBase: string;

  const send = (key: string, value: string) =>
    fetch(`${base}/write`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': key,
        'x-test-auth': 'yes',
      },
      body: JSON.stringify({ value }),
    });

  const count = async (value: string) =>
    (
      await pool.query(
        `SELECT count(*)::int AS count FROM ${schema}.writes WHERE value = $1`,
        [value],
      )
    ).rows[0].count;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
      throw new Error(
        'DATABASE_URL and REDIS_URL are required for integration tests',
      );
    }
    await redis.connect();
    await redis.del(anonymousKey('127.0.0.1'), anonymousKey('198.51.100.27'));
    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(`CREATE TABLE ${schema}.writes (value text NOT NULL)`);
    const auth: Authenticator = {
      authenticate: async (req) =>
        req.headers['x-test-auth'] === 'yes'
          ? { id: caller, roles: ['owner'] }
          : req.headers['x-test-auth'] === 'rate'
            ? { id: rateCaller, roles: ['owner'] }
            : null,
    };
    app = await NestFactory.create(TestModule, { logger: false });
    configureGateway(app, pool, redis, auth);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    trustedApp = await NestFactory.create(TestModule, { logger: false });
    configureGateway(
      trustedApp,
      pool,
      redis,
      auth,
      '127.0.0.0/8',
      'https://chappi.store',
    );
    await trustedApp.listen(0, '127.0.0.1');
    trustedBase = await trustedApp.getUrl();
    untrustedApp = await NestFactory.create(TestModule, { logger: false });
    configureGateway(untrustedApp, pool, redis, auth, '10.40.1.0/24');
    await untrustedApp.listen(0, '127.0.0.1');
    untrustedBase = await untrustedApp.getUrl();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (trustedApp) await trustedApp.close();
    if (untrustedApp) await untrustedApp.close();
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.query(
      'DELETE FROM gateway.idempotency_keys WHERE caller_id = $1',
      [caller],
    );
    await pool.end();
    if (redis.status === 'ready') {
      await redis.del(anonymousKey('127.0.0.1'), anonymousKey('198.51.100.27'));
      await redis.quit();
    } else redis.disconnect();
  });

  it('lets the shopper web app on chappi.store call the API from a browser, and no other site', async () => {
    const preflight = (to: string, origin: string) =>
      fetch(`${to}/anything`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization,idempotency-key',
        },
      });
    const allowed = await preflight(trustedBase, 'https://chappi.store');
    expect(allowed.headers.get('access-control-allow-origin')).toBe(
      'https://chappi.store',
    );
    expect(allowed.headers.get('access-control-allow-headers')).toMatch(
      /Idempotency-Key/i,
    );
    expect(allowed.headers.get('access-control-allow-credentials')).toBeNull();
    expect(
      (await preflight(trustedBase, 'https://evil.example')).headers.get(
        'access-control-allow-origin',
      ),
    ).toBeNull();
    expect(
      (await preflight(base, 'https://chappi.store')).headers.get(
        'access-control-allow-origin',
      ),
    ).toBeNull();
  });

  it('returns the stored status and body for the same key and body with one write', async () => {
    const first = await send('replay-key', 'replay');
    const second = await send('replay-key', 'replay');
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await Promise.all([first.json(), second.json()])).toEqual([
      { value: 'replay' },
      { value: 'replay' },
    ]);
    expect(await count('replay')).toBe(1);
    const stored = await pool.query(
      'SELECT response_status, response_body FROM gateway.idempotency_keys WHERE caller_id = $1 AND key = $2',
      [caller, 'replay-key'],
    );
    expect(stored.rows).toEqual([
      { response_status: 201, response_body: { value: 'replay' } },
    ]);
  });

  it('rejects the same key with a different body without another write', async () => {
    expect((await send('conflict-key', 'original')).status).toBe(201);
    const before = writes;
    expect((await send('conflict-key', 'different')).status).toBe(409);
    expect(writes).toBe(before);
    expect(await count('original')).toBe(1);
    expect(await count('different')).toBe(0);
  });

  it('writes exactly once for two simultaneous requests with the same key', async () => {
    const before = writes;
    const responses = await Promise.all([
      send('concurrent-key', 'concurrent'),
      send('concurrent-key', 'concurrent'),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(
      await Promise.all(responses.map((response) => response.json())),
    ).toEqual([{ value: 'concurrent' }, { value: 'concurrent' }]);
    expect(writes - before).toBe(1);
    expect(await count('concurrent')).toBe(1);
  });

  it('rolls back the key and write on failure and succeeds on the same retry', async () => {
    failNextWrite = true;
    const response = await send('rollback-key', 'rollback');
    expect(response.status).toBe(500);
    expect(await count('rollback')).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM gateway.idempotency_keys WHERE caller_id = $1 AND key = 'rollback-key'",
          [caller],
        )
      ).rows[0].count,
    ).toBe(0);
    const retry = await send('rollback-key', 'rollback');
    expect(retry.status).toBe(201);
    expect(await retry.json()).toEqual({ value: 'rollback' });
    expect(await count('rollback')).toBe(1);
  });

  it('honours forwarded addresses only from an explicitly trusted proxy CIDR', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.27' };
    const untrusted = await fetch(`${base}/address`, { headers });
    const outsideCidr = await fetch(`${untrustedBase}/address`, { headers });
    const trusted = await fetch(`${trustedBase}/address`, { headers });
    expect(untrusted.status).toBe(200);
    expect(outsideCidr.status).toBe(200);
    expect(trusted.status).toBe(200);
    expect(await untrusted.json()).toEqual({ ip: '127.0.0.1' });
    expect(await outsideCidr.json()).toEqual({ ip: '127.0.0.1' });
    expect(await trusted.json()).toEqual({ ip: '198.51.100.27' });
  });

  it('enforces the actual Redis anonymous limit and supplies Retry-After', async () => {
    let response: Response | undefined;
    await redis.del(anonymousKey('127.0.0.1'));
    for (let i = 0; i < 30; i++) {
      response = await fetch(`${base}/public`);
      expect(response.status).toBe(200);
    }
    response = await fetch(`${base}/public`);
    expect(response?.status).toBe(429);
    expect(Number(response?.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('enforces the actual Redis signed-in limit and supplies Retry-After', async () => {
    let response: Response;
    for (let i = 0; i < 120; i++) {
      response = await fetch(`${base}/public`, {
        headers: { 'x-test-auth': 'rate' },
      });
      expect(response.status).toBe(200);
    }
    response = await fetch(`${base}/public`, {
      headers: { 'x-test-auth': 'rate' },
    });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
