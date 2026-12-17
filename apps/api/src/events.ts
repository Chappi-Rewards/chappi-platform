import { randomUUID } from 'node:crypto';
import { context, propagation, ROOT_CONTEXT, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Pool, PoolClient } from 'pg';
import { RELAY_MAX_ATTEMPTS } from '../../../packages/config/params.js';
import { log } from './logging.js';
import { retryDelayMilliseconds } from './retry-policy.js';

export const schemas = [
  'identity', 'catalogue', 'offers', 'verification', 'ledger', 'campaigns',
  'payments', 'orders', 'supply', 'bills', 'risk', 'credit', 'support', 'field', 'ops',
] as const;
const schemaSet = new Set<string>(schemas);

function outbox(schema: string): string {
  if (!schemaSet.has(schema)) throw new Error(`Unknown outbox schema: ${schema}`);
  return `"${schema}".outbox`;
}

async function transaction<T>(pool: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      log('error', 'Event transaction rollback failed', { error: String(rollbackError) });
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface EventInput {
  schema: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
}

export interface EventRecord {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: unknown;
}

export interface Subscriber {
  name: string;
  handle(event: EventRecord, client: PoolClient): Promise<void>;
}

// The caller must pass the same transaction used for the business record.
export async function publishEvent(client: PoolClient, event: EventInput): Promise<string> {
  const table = outbox(event.schema);
  const isolation = await client.query<{ transaction_isolation: string }>('SHOW transaction_isolation');
  if (isolation.rows[0].transaction_isolation !== 'read committed') {
    throw new Error('Event publishing requires READ COMMITTED isolation');
  }
  await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('subscribers:' || $1, 0))", [
    event.schema,
  ]);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('aggregate:' || $1 || ':' || $2, 0))", [
    event.schema, event.aggregateId,
  ]);
  const prior = await client.query<{ last_id: string }>(
    'SELECT last_id FROM platform.event_sequences WHERE source_schema = $1 AND aggregate_id = $2',
    [event.schema, event.aggregateId],
  );
  const last = prior.rows[0]?.last_id.replaceAll('-', '').slice(0, 12);
  const now = BigInt(Date.now());
  const previous = last ? BigInt(`0x${last}`) : -1n;
  const millis = now > previous ? now : previous + 1n;
  if (millis > 0xffffffffffffn) throw new Error('UUIDv7 timestamp exhausted');
  const random = randomUUID().replaceAll('-', '');
  const hex = `${millis.toString(16).padStart(12, '0')}7${random.slice(13, 16)}${random.slice(16)}`;
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  await client.query(
    `INSERT INTO platform.event_sequences (source_schema, aggregate_id, last_id) VALUES ($1,$2,$3)
     ON CONFLICT (source_schema, aggregate_id) DO UPDATE SET last_id = EXCLUDED.last_id`,
    [event.schema, event.aggregateId, id],
  );
  await client.query(
    `INSERT INTO ${table} (id, aggregate_type, aggregate_id, event_type, payload, created_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,clock_timestamp())`,
    [id, event.aggregateType, event.aggregateId, event.eventType, JSON.stringify(event.payload)],
  );
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  if (carrier.traceparent) {
    await client.query(
      `INSERT INTO platform.event_trace_context (source_schema,event_id,traceparent,tracestate)
       VALUES ($1,$2,$3,$4)`,
      [event.schema, id, carrier.traceparent, carrier.tracestate ?? null],
    );
  }
  await client.query(
    `INSERT INTO platform.event_deliveries (source_schema, event_id, subscriber)
     SELECT source_schema, $2, subscriber FROM platform.event_subscribers WHERE source_schema = $1`,
    [event.schema, id],
  );
  return id;
}

export async function registerSubscriber(pool: Pool, schema: string, subscriber: string): Promise<void> {
  outbox(schema);
  if (!subscriber.trim()) throw new Error('Subscriber name is required');
  await transaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('subscribers:' || $1, 0))", [schema]);
    await client.query(
      'INSERT INTO platform.event_subscribers (source_schema, subscriber) VALUES ($1,$2) ON CONFLICT DO NOTHING',
      [schema, subscriber],
    );
  });
}

export async function replayHistory(pool: Pool, schema: string, subscriber: string, start: Date): Promise<number> {
  const table = outbox(schema);
  if (Number.isNaN(start.getTime())) throw new Error('Replay requires a valid start time');
  return transaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('subscribers:' || $1, 0))", [schema]);
    const result = await client.query(
      `INSERT INTO platform.event_deliveries (source_schema,event_id,subscriber)
       SELECT $1,e.id,$2 FROM ${table} e
       JOIN platform.event_subscribers s ON s.source_schema=$1 AND s.subscriber=$2
       WHERE e.created_at >= $3 AND e.created_at < s.registered_at
       ON CONFLICT DO NOTHING`,
      [schema, subscriber, start],
    );
    return result.rowCount ?? 0;
  });
}

export async function resolveDeadLetter(
  pool: Pool, schema: string, eventId: string, subscriber: string, action: 'replay' | 'discard',
): Promise<void> {
  outbox(schema);
  await transaction(pool, async (client) => {
    const result = await client.query(
      `UPDATE platform.event_deliveries SET status=$4, attempts=0, next_attempt_at=now(), last_error=NULL
       WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3 AND status='dead' RETURNING event_id`,
      [schema, eventId, subscriber, action === 'replay' ? 'pending' : 'discarded'],
    );
    if (result.rowCount !== 1) throw new Error('Dead letter not found');
    await client.query(
      'DELETE FROM platform.dead_letters WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3',
      [schema, eventId, subscriber],
    );
  });
}

export async function relayOnce(pool: Pool, schema: string, subscribers: Subscriber[]): Promise<boolean> {
  const table = outbox(schema);
  const names = subscribers.map((subscriber) => subscriber.name);
  if (new Set(names).size !== names.length) throw new Error('Duplicate subscriber implementation');
  if (names.length === 0) return false;
  return transaction(pool, async (client) => {
    const lock = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtextextended('relay:' || $1, 0)) AS locked",
      [schema],
    );
    if (!lock.rows[0].locked) return false;
    const result = await client.query<EventRecord & { subscriber: string; attempts: number; traceparent: string | null; tracestate: string | null }>(
      `SELECT e.id,e.aggregate_type,e.aggregate_id,e.event_type,e.payload,d.subscriber,d.attempts,t.traceparent,t.tracestate
       FROM platform.event_deliveries d JOIN ${table} e ON e.id=d.event_id
       LEFT JOIN platform.event_trace_context t ON t.source_schema=d.source_schema AND t.event_id=d.event_id
       WHERE d.source_schema=$1 AND d.subscriber=ANY($2::text[]) AND d.status='pending'
         AND d.next_attempt_at <= now()
         AND NOT EXISTS (
           SELECT 1 FROM platform.event_deliveries p JOIN ${table} old ON old.id=p.event_id
           WHERE p.source_schema=d.source_schema AND p.subscriber=d.subscriber
             AND old.aggregate_id=e.aggregate_id AND old.id<e.id
             AND p.status IN ('pending','dead')
         )
       ORDER BY e.id,d.subscriber LIMIT 1 FOR UPDATE OF d`,
      [schema, names],
    );
    const event = result.rows[0];
    if (!event) return false;
    const subscriber = subscribers.find((item) => item.name === event.subscriber);
    if (!subscriber) throw new Error('Subscriber implementation disappeared');
    const carrier: Record<string, string> = {};
    if (event.traceparent) carrier.traceparent = event.traceparent;
    if (event.tracestate) carrier.tracestate = event.tracestate;
    const parent = propagation.extract(ROOT_CONTEXT, carrier);
    return trace.getTracer('chappi.events').startActiveSpan('outbox.delivery', {}, parent, async (span) => {
      try {
        await client.query('SAVEPOINT consume_event');
        try {
          const inserted = await client.query(
            `INSERT INTO platform.processed_events (source_schema,event_id,subscriber)
             VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id`,
            [schema, event.id, subscriber.name],
          );
          if (inserted.rowCount === 1) await subscriber.handle(event, client);
          await client.query('RELEASE SAVEPOINT consume_event');
          await client.query(
            `UPDATE platform.event_deliveries SET status='delivered',last_error=NULL
             WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3`,
            [schema, event.id, subscriber.name],
          );
        } catch (error) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
          await client.query('ROLLBACK TO SAVEPOINT consume_event');
          const message = error instanceof Error ? error.message : String(error);
          const attempts = event.attempts + 1;
          const dead = attempts >= RELAY_MAX_ATTEMPTS;
          const delay = dead ? 0 : retryDelayMilliseconds(attempts);
          await client.query(
            `UPDATE platform.event_deliveries SET status=$4,attempts=$5,last_error=$6,
             next_attempt_at=clock_timestamp()+($7 * interval '1 millisecond')
             WHERE source_schema=$1 AND event_id=$2 AND subscriber=$3`,
            [schema, event.id, subscriber.name, dead ? 'dead' : 'pending', attempts, message, delay],
          );
          if (dead) {
            await client.query(
              `INSERT INTO platform.dead_letters (source_schema,event_id,subscriber,last_error)
               VALUES ($1,$2,$3,$4) ON CONFLICT (source_schema,event_id,subscriber)
               DO UPDATE SET last_error=EXCLUDED.last_error,failed_at=clock_timestamp()`,
              [schema, event.id, subscriber.name, message],
            );
            log('error', 'Outbox dead letter', { eventId: event.id, subscriber: subscriber.name, lastError: message });
          }
        }
        return true;
      } finally {
        span.end();
      }
    });
  });
}

export async function runRelay(
  pool: Pool, schema: string, subscribers: Subscriber[], signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    const delivered = await relayOnce(pool, schema, subscribers);
    if (!delivered && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(finish, 1000);
        function finish() {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
        if (signal.aborted) finish();
      });
    }
  }
}
