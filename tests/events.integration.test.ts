import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { RELAY_MAX_ATTEMPTS } from '../packages/config/params.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  publishEvent, registerSubscriber, relayOnce, replayHistory, resolveDeadLetter,
  type Subscriber,
} from '../apps/api/src/events.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';

describe.skipIf(!enabled)('event delivery integration', () => {
  afterEach(() => vi.restoreAllMocks());
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 70 });
  const suffix = randomUUID().replaceAll('-', '');
  const schema = 'identity';
  const names = [`a_${suffix}`, `b_${suffix}`];
  const ids: string[] = [];
  const aggregates: string[] = [];
  const results: string[] = [];
  let failing = false;
  const subscribers: Subscriber[] = names.map((name) => ({
    name,
    handle: async (event, client) => {
      if (failing && name === names[0] && event.event_type === 'test.fail') throw new Error('injected failure');
      await client.query(`INSERT INTO "${table}".received(event_id,subscriber) VALUES ($1,$2)`, [
        event.id, name,
      ]);
      results.push(`${name}:${event.id}`);
    },
  }));
  const table = `events_test_${suffix}`;

  async function send(aggregateId: string, eventType = 'test.ok') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const id = await publishEvent(client, {
        schema, aggregateType: 'test', aggregateId, eventType, payload: {},
      });
      await client.query('COMMIT');
      ids.push(id);
      aggregates.push(aggregateId);
      return id;
    } finally {
      client.release();
    }
  }

  async function drain(handlers = subscribers) {
    for (let i = 0; i < 1000; i++) {
      if (!(await relayOnce(pool, schema, handlers))) return;
    }
    throw new Error('Relay did not drain');
  }

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
    await pool.query(`CREATE SCHEMA "${table}"`);
    await pool.query(`CREATE TABLE "${table}".received(event_id uuid,subscriber text,primary key(event_id,subscriber))`);
    for (const name of names) await registerSubscriber(pool, schema, name);
  });

  afterAll(async () => {
    await pool.query('DELETE FROM platform.processed_events WHERE source_schema=$1 AND subscriber=ANY($2)', [schema, names]);
    await pool.query('DELETE FROM platform.dead_letters WHERE source_schema=$1 AND subscriber=ANY($2)', [schema, names]);
    await pool.query('DELETE FROM platform.event_deliveries WHERE source_schema=$1 AND subscriber=ANY($2)', [schema, names]);
    await pool.query('DELETE FROM platform.event_subscribers WHERE source_schema=$1 AND subscriber=ANY($2)', [schema, names]);
    await pool.query('DELETE FROM identity.outbox WHERE id=ANY($1::uuid[])', [ids]);
    await pool.query('DELETE FROM platform.event_sequences WHERE source_schema=$1 AND aggregate_id=ANY($2::uuid[])', [schema, aggregates]);
    await pool.query(`DROP SCHEMA IF EXISTS "${table}" CASCADE`);
    await pool.end();
  });

  it('rollback publishes nothing; commit reaches each subscriber once with two relay instances', async () => {
    const aggregateId = randomUUID();
    const client = await pool.connect();
    await client.query('BEGIN');
    const rolledBack = await publishEvent(client, {
      schema, aggregateType: 'test', aggregateId, eventType: 'test.ok', payload: {},
    });
    await client.query('ROLLBACK');
    client.release();
    expect((await pool.query('SELECT id FROM identity.outbox WHERE id=$1', [rolledBack])).rowCount).toBe(0);
    expect((await pool.query('SELECT event_id FROM platform.event_deliveries WHERE event_id=$1', [rolledBack])).rowCount).toBe(0);
    const id = await send(aggregateId);
    await Promise.all([drain(), drain()]);
    await drain();
    const received = await pool.query(`SELECT subscriber FROM "${table}".received WHERE event_id=$1 ORDER BY subscriber`, [id]);
    expect(received.rows.map((row) => row.subscriber)).toEqual([...names].sort());
    expect(results.filter((item) => item.endsWith(id))).toHaveLength(2);
  });

  it('events for one aggregate arrive in commit order', async () => {
    const aggregateId = randomUUID();
    aggregates.push(aggregateId);
    const first = await pool.connect();
    const second = await pool.connect();
    try {
      await first.query('BEGIN');
      await second.query('BEGIN');
      const firstId = await publishEvent(first, { schema, aggregateType: 'test', aggregateId, eventType: 'test.ok', payload: {} });
      let completed = false;
      const next = publishEvent(second, { schema, aggregateType: 'test', aggregateId, eventType: 'test.ok', payload: {} }).then((id) => {
        completed = true;
        return id;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(completed).toBe(false);
      await first.query('COMMIT');
      ids.push(firstId);
      const secondId = await next;
      await second.query('COMMIT');
      ids.push(secondId);
      expect(firstId < secondId).toBe(true);
      await drain();
      for (const name of names) {
        expect(results.filter((item) => item === `${name}:${firstId}` || item === `${name}:${secondId}`)).toEqual([
          `${name}:${firstId}`, `${name}:${secondId}`,
        ]);
      }
    } finally {
      first.release();
      second.release();
    }
  });

  it('delivers an earlier ID that commits after an unrelated later event', async () => {
    const client = await pool.connect();
    const aggregateId = randomUUID();
    aggregates.push(aggregateId);
    try {
      await client.query('BEGIN');
      const late = await publishEvent(client, { schema, aggregateType: 'test', aggregateId, eventType: 'test.ok', payload: {} });
      await new Promise((resolve) => setTimeout(resolve, 5));
      const early = await send(randomUUID());
      expect(late < early).toBe(true);
      await drain();
      expect(results).toContain(`${names[0]}:${early}`);
      expect(results).not.toContain(`${names[0]}:${late}`);
      await client.query('COMMIT');
      ids.push(late);
      await drain();
      expect(results).toContain(`${names[0]}:${late}`);
    } finally {
      client.release();
    }
  });

  it('50 concurrent transactions on different aggregates do not wait on one lock', async () => {
    const blocker = await pool.connect();
    const blockedAggregate = randomUUID();
    const clients = await Promise.all(Array.from({ length: 50 }, () => pool.connect()));
    aggregates.push(blockedAggregate);
    try {
      await blocker.query('BEGIN');
      const blockerId = await publishEvent(blocker, {
        schema, aggregateType: 'test', aggregateId: blockedAggregate, eventType: 'test.ok', payload: {},
      });
      const all = Promise.all(clients.map(async (client) => {
        const aggregateId = randomUUID();
        await client.query('BEGIN');
        const id = await publishEvent(client, {
          schema, aggregateType: 'test', aggregateId, eventType: 'test.ok', payload: {},
        });
        return { id, aggregateId };
      }));
      const outcome = await Promise.race([all.then(() => 'complete'), new Promise<string>((resolve) => setTimeout(() => resolve('blocked'), 5000))]);
      expect(outcome).toBe('complete');
      const published = await all;
      await Promise.all(clients.map((client) => client.query('COMMIT')));
      ids.push(...published.map((event) => event.id));
      aggregates.push(...published.map((event) => event.aggregateId));
      await blocker.query('ROLLBACK');
      expect((await pool.query('SELECT id FROM identity.outbox WHERE id=$1', [blockerId])).rowCount).toBe(0);
      await drain();
    } finally {
      await Promise.all(clients.map(async (client) => {
        await client.query('ROLLBACK');
        client.release();
      }));
      blocker.release();
    }
  }, 30000);

  it('dead letters block only the affected aggregate and support replay and discard', async () => {
    const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const aggregate = randomUUID();
    failing = true;
    const failed = await send(aggregate, 'test.fail');
    const later = await send(aggregate);
    const other = await send(randomUUID());
    await drain([subscribers[1]]);
    expect(results).toContain(`${names[1]}:${later}`);
    for (let attempt = 1; attempt <= RELAY_MAX_ATTEMPTS; attempt++) {
      for (let deliveries = 0; deliveries < 100; deliveries++) {
        await relayOnce(pool, schema, [subscribers[0]]);
        const state = await pool.query(`SELECT status,attempts FROM platform.event_deliveries WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3`, [schema, failed, names[0]]);
        if (state.rows[0].attempts === attempt) {
          expect(state.rows[0].status).toBe(attempt === RELAY_MAX_ATTEMPTS ? 'dead' : 'pending');
          const dead = await pool.query('SELECT 1 FROM platform.dead_letters WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3', [schema, failed, names[0]]);
          expect(dead.rowCount).toBe(attempt === RELAY_MAX_ATTEMPTS ? 1 : 0);
          break;
        }
        if (deliveries === 99) throw new Error(`Attempt ${attempt} did not run`);
      }
      await pool.query(`UPDATE platform.event_deliveries SET next_attempt_at=now() WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3 AND status='pending'`, [schema, failed, names[0]]);
    }
    await drain([subscribers[0]]);
    expect((await pool.query('SELECT last_error FROM platform.dead_letters WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3', [schema, failed, names[0]])).rows).toEqual([{ last_error: 'injected failure' }]);
    expect((await pool.query('SELECT attempts FROM platform.event_deliveries WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3', [schema, failed, names[0]])).rows[0].attempts).toBe(10);
    expect(errors.mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({ level: 'error', eventId: failed, subscriber: names[0], lastError: 'injected failure', traceId: null }),
    );
    expect(results).toContain(`${names[0]}:${other}`);
    expect(results).not.toContain(`${names[0]}:${later}`);
    failing = false;
    await resolveDeadLetter(pool, schema, failed, names[0], 'replay');
    await drain();
    expect(results.indexOf(`${names[0]}:${failed}`)).toBeLessThan(results.indexOf(`${names[0]}:${later}`));
    failing = true;
    const discardAggregate = randomUUID();
    const discarded = await send(discardAggregate, 'test.fail');
    const afterDiscard = await send(discardAggregate);
    for (let i = 0; i < 100; i++) {
      const state = await pool.query(`SELECT status FROM platform.event_deliveries WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3`, [schema, discarded, names[0]]);
      if (state.rows[0].status === 'dead') break;
      await relayOnce(pool, schema, [subscribers[0]]);
      await pool.query(`UPDATE platform.event_deliveries SET next_attempt_at=now() WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3 AND status='pending'`, [schema, discarded, names[0]]);
    }
    await resolveDeadLetter(pool, schema, discarded, names[0], 'discard');
    expect((await pool.query('SELECT status FROM platform.event_deliveries WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3', [schema, discarded, names[0]])).rows[0].status).toBe('discarded');
    failing = false;
    await drain();
    expect(results).toContain(`${names[0]}:${afterDiscard}`);
  }, 30000);

  it('new subscribers receive only events committed after registration unless history is requested', async () => {
    const old = await send(randomUUID());
    const name = `new_${suffix}`;
    names.push(name);
    const handler: Subscriber = { name, handle: async (event) => { results.push(`${name}:${event.id}`); } };
    await registerSubscriber(pool, schema, name);
    const fresh = await send(randomUUID());
    await drain([...subscribers, handler]);
    expect(results).not.toContain(`${name}:${old}`);
    expect(results).toContain(`${name}:${fresh}`);
    await replayHistory(pool, schema, name, new Date(0));
    await drain([handler]);
    expect(results).toContain(`${name}:${old}`);
  });
});
