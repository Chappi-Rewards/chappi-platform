import 'reflect-metadata';
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureGateway } from '../apps/api/src/app.js';
import { Public, type Authenticator } from '../apps/api/src/gateway.js';
import { currentTransaction } from '../apps/api/src/idempotency.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const caller = randomUUID();
const rateCaller = randomUUID();
const schema = `gateway_test_${randomUUID().replaceAll('-', '')}`;
let writes = 0;

@Controller()
class TestController {
  @Get('public')
  @Public()
  read() {
    return { ok: true };
  }

  @Post('write')
  async write(@Body() body: { value: string; fail?: boolean }) {
    await currentTransaction().query(`INSERT INTO ${schema}.writes(value) VALUES ($1)`, [
      body.value,
    ]);
    writes++;
    if (body.fail) throw new Error('test failure');
    return { value: body.value };
  }
}

@Module({ controllers: [TestController] })
class TestModule {}

describe.skipIf(!enabled)('PostgreSQL and Redis integration', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
      throw new Error('DATABASE_URL and REDIS_URL are required for integration tests');
    }
    await redis.connect();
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
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool.query('DELETE FROM gateway.idempotency_keys WHERE caller_id = $1', [caller]);
    await pool.end();
    if (redis.status === 'ready') await redis.quit();
    else redis.disconnect();
  });

  it('replays concurrent writes exactly once and rejects a conflicting request', async () => {
    const send = (value: string) =>
      fetch(`${base}/write`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'integration-key',
          'x-test-auth': 'yes',
        },
        body: JSON.stringify({ value }),
      });
    const responses = await Promise.all([send('one'), send('one')]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(await Promise.all(responses.map((response) => response.json()))).toEqual([
      { value: 'one' },
      { value: 'one' },
    ]);
    expect(writes).toBe(1);
    expect((await pool.query(`SELECT count(*)::int AS count FROM ${schema}.writes`)).rows[0].count).toBe(1);
    expect((await send('different')).status).toBe(409);
  });

  it('rolls back both the write and the key on failure', async () => {
    const response = await fetch(`${base}/write`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'rollback-key',
        'x-test-auth': 'yes',
      },
      body: JSON.stringify({ value: 'rollback', fail: true }),
    });
    expect(response.status).toBe(500);
    expect((await pool.query(`SELECT count(*)::int AS count FROM ${schema}.writes WHERE value = 'rollback'`)).rows[0].count).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS count FROM gateway.idempotency_keys WHERE caller_id = $1 AND key = 'rollback-key'", [caller])).rows[0].count).toBe(0);
  });

  it('enforces the actual Redis anonymous limit and supplies Retry-After', async () => {
    let response: Response | undefined;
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
      response = await fetch(`${base}/public`, { headers: { 'x-test-auth': 'rate' } });
      expect(response.status).toBe(200);
    }
    response = await fetch(`${base}/public`, { headers: { 'x-test-auth': 'rate' } });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
