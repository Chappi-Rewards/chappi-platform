import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appModule, configureGateway } from '../apps/api/src/app.js';
import {
  FakeSendCode,
  identity,
} from '../apps/api/src/modules/identity/index.js';
import { support } from '../apps/api/src/modules/support/index.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';
const keys = {
  field: Buffer.alloc(32, 181),
  lookup: Buffer.alloc(32, 182),
  token: Buffer.alloc(32, 183),
};

type Ticket = {
  id: string;
  status: string;
  storeId: string | null;
  shopperId: string | null;
  waitingSince: string | null;
  resolution: string | null;
  messages: { from: string; text: string }[];
};
type Reply = {
  status: number;
  body: Record<string, unknown> & { error?: string };
};

describe.skipIf(!enabled)('support tickets', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL ?? '', { lazyConnect: true });
  const users = identity({ pool, redis, keys, sendCode: new FakeSendCode() });
  const storeOf = new Map<string, string>();
  const help = support({
    pool,
    nameOf: async (caller) =>
      caller.roles.includes('ops_support') ? 'Chappi support' : 'Aisha Bello',
    storeOf: async (caller) => storeOf.get(caller.id) ?? null,
    stores: {
      store: async (_db, id) => ({
        id,
        name: 'Alhaji Musa Stores',
        area: 'Nyanya',
      }),
    },
    activity: async () => ({ lastSaleAt: null, salesToday: 3 }),
  });
  const tokens = users.authenticator['tokens'];
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  const call = async (
    method: string,
    path: string,
    token: string,
    body?: unknown,
  ): Promise<Reply> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
    if (method !== 'GET') headers['idempotency-key'] = randomUUID();
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  beforeAll(async () => {
    await redis.connect();
    app = await NestFactory.create(appModule([users.module, help.module]), {
      logger: false,
    });
    configureGateway(app, pool, redis, users.authenticator);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(async () => {
    await redis.del(
      `gateway:rate:${createHash('sha256').update('ip:127.0.0.1').digest('hex')}`,
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    await pool.end();
    await redis.quit();
  });

  it('opens a ticket, keeps the wait clock until support replies, and resolves it into the audit log', async () => {
    const shopperId = randomUUID();
    const shopper = tokens.issue(shopperId, ['shopper']).token;
    const agentId = randomUUID();
    const agent = tokens.issue(agentId, ['ops_support']).token;
    const opened = await call('POST', '/v1/support/tickets', shopper, {
      subject: 'Points did not come',
      text: 'I bought at Halima Stores and got no points.',
    });
    expect(opened.status).toBe(201);
    const ticket = opened.body as unknown as Ticket;
    expect(ticket).toMatchObject({ status: 'open', shopperId, storeId: null });
    expect(ticket.waitingSince).not.toBeNull();

    const inbox = (
      await call('GET', '/v1/ops/support/tickets?status=open', agent)
    ).body.items as Ticket[];
    expect(inbox.some((t) => t.id === ticket.id)).toBe(true);
    expect((await call('GET', '/v1/ops/support/tickets', shopper)).status).toBe(
      403,
    );

    const replied = (
      await call('POST', `/v1/support/tickets/${ticket.id}/messages`, agent, {
        text: 'Which day was it?',
      })
    ).body as unknown as Ticket;
    expect(replied.waitingSince).toBeNull();
    expect(replied.messages.map((m) => m.from)).toEqual([
      'customer',
      'support',
    ]);
    const again = (
      await call('POST', `/v1/support/tickets/${ticket.id}/messages`, shopper, {
        text: 'Yesterday evening',
      })
    ).body as unknown as Ticket;
    expect(again.waitingSince).not.toBeNull();

    const resolved = (
      await call(
        'POST',
        `/v1/ops/support/tickets/${ticket.id}/resolve`,
        agent,
        { note: 'Points posted after the fraud check.' },
      )
    ).body as unknown as Ticket;
    expect(resolved).toMatchObject({
      status: 'resolved',
      resolution: 'Points posted after the fraud check.',
      waitingSince: null,
    });
    const audit = await pool.query<{ action: string; actor_role: string }>(
      'SELECT action, actor_role FROM audit.audit_log WHERE entity_id = $1',
      [ticket.id],
    );
    expect(audit.rows).toEqual([
      { action: 'support.resolve', actor_role: 'ops_support' },
    ]);
    expect(
      (
        await call(
          'POST',
          `/v1/ops/support/tickets/${ticket.id}/resolve`,
          agent,
          { note: 'Again' },
        )
      ).body.error,
    ).toBe('already_resolved');

    const mine = (await call('GET', '/v1/support/tickets', shopper)).body
      .items as Ticket[];
    expect(mine.map((t) => t.id)).toEqual([ticket.id]);
  });

  it("files a store owner's ticket against the store, shows the store to support, and keeps strangers out", async () => {
    const ownerId = randomUUID();
    const storeId = randomUUID();
    storeOf.set(ownerId, storeId);
    const owner = tokens.issue(ownerId, ['merchant_owner']).token;
    const ticket = (
      await call('POST', '/v1/support/tickets', owner, {
        subject: 'Payout late',
        text: 'My payout did not come today.',
      })
    ).body as unknown as Ticket;
    expect(ticket).toMatchObject({ storeId, shopperId: null });
    const agent = tokens.issue(randomUUID(), ['ops_support']).token;
    const detail = (
      await call('GET', `/v1/ops/support/tickets/${ticket.id}`, agent)
    ).body;
    expect(detail.store).toEqual({
      id: storeId,
      name: 'Alhaji Musa Stores',
      area: 'Nyanya',
      lastSaleAt: null,
      salesToday: 3,
    });
    const stranger = tokens.issue(randomUUID(), ['shopper']).token;
    expect(
      (
        await call(
          'POST',
          `/v1/support/tickets/${ticket.id}/messages`,
          stranger,
          { text: 'Hi' },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call('POST', '/v1/support/tickets', owner, {
          subject: 'x',
          text: 'y',
        })
      ).body.error,
    ).toBe('invalid_subject');
  });
});
