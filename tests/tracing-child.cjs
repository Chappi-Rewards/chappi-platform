const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { InMemorySpanExporter, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');
const { startTelemetry } = require('../dist/apps/api/src/telemetry.js');

const exporter = new InMemorySpanExporter();
const sdk = startTelemetry({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
const http = require('node:http');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { publishEvent, registerSubscriber } = require('../dist/apps/api/src/events.js');
const { RelayLifecycle, ready } = require('../dist/apps/api/src/lifecycle.js');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = new Redis(process.env.REDIS_URL, { lazyConnect: true });
  const name = `trace_${randomUUID().replaceAll('-', '')}`;
  const table = `trace_test_${randomUUID().replaceAll('-', '')}`;
  const aggregate = randomUUID();
  let eventId;
  let releaseDelivery;
  const delivered = new Promise((resolve) => { releaseDelivery = resolve; });
  let finishDelivery;
  const allowDelivery = new Promise((resolve) => { finishDelivery = resolve; });
  const relay = new RelayLifecycle(pool, {
    identity: [{
      name,
      async handle(event, client) {
        await client.query('SELECT 42 AS relay_delivery');
        releaseDelivery(event.id);
        await allowDelivery;
      },
    }],
  });
  let server;
  try {
    assert.equal(await ready(pool, redis, relay), false);
    await redis.connect();
    assert.equal(await ready(pool, redis, relay), false);
    await pool.query(`CREATE TABLE public."${table}" (value text NOT NULL)`);
    await registerSubscriber(pool, 'identity', name);
    relay.start();
    assert.equal(await ready(pool, redis, relay), true);
    server = http.createServer(async (_req, res) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`INSERT INTO public."${table}" (value) VALUES ($1)`, ['business-write']);
        await redis.ping();
        eventId = await publishEvent(client, {
          schema: 'identity', aggregateType: 'trace-test', aggregateId: aggregate,
          eventType: 'trace.test', payload: {},
        });
        await client.query('COMMIT');
        res.writeHead(200).end('ok');
      } catch (error) {
        await client.query('ROLLBACK');
        res.writeHead(500).end(String(error));
      } finally {
        client.release();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/trace`, (response) => {
        response.resume();
        response.on('end', () => response.statusCode === 200 ? resolve() : reject(new Error(`HTTP ${response.statusCode}`)));
      }).on('error', reject);
    });
    assert.equal(await delivered, eventId);
    const stopping = relay.stop();
    assert.equal(await ready(pool, redis, relay), false);
    let stopped = false;
    stopping.then(() => { stopped = true; });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(stopped, false, 'shutdown must wait for the in-flight delivery');
    finishDelivery();
    await stopping;
    const spans = exporter.getFinishedSpans();
    const request = spans.find((span) => span.kind === 1 && span.name.includes('GET'));
    const delivery = spans.find((span) => span.name === 'outbox.delivery');
    assert.ok(request, 'missing HTTP server span');
    assert.ok(delivery, 'missing relay span');
    assert.equal(delivery.spanContext().traceId, request.spanContext().traceId);
    assert.equal(delivery.parentSpanContext.spanId, request.spanContext().spanId);
    const db = spans.filter((span) => span.spanContext().traceId === request.spanContext().traceId &&
      (span.attributes['db.system'] || span.attributes['db.system.name']));
    assert.ok(db.length >= 2, 'missing instrumented database spans');
    assert.ok(db.some((span) => span.parentSpanContext?.spanId === request.spanContext().spanId),
      'missing database write within the request');
    assert.ok(db.some((span) => span.parentSpanContext?.spanId === delivery.spanContext().spanId),
      'missing database operation within relay delivery');
    assert.ok(spans.some((span) => span.spanContext().traceId === request.spanContext().traceId &&
      span.name.toLowerCase().includes('ping')), 'missing ioredis span');
  } finally {
    finishDelivery();
    await relay.stop();
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.query('DELETE FROM platform.processed_events WHERE source_schema=$1 AND subscriber=$2', ['identity', name]);
    await pool.query('DELETE FROM platform.dead_letters WHERE source_schema=$1 AND subscriber=$2', ['identity', name]);
    await pool.query('DELETE FROM platform.event_deliveries WHERE source_schema=$1 AND subscriber=$2', ['identity', name]);
    await pool.query('DELETE FROM platform.event_subscribers WHERE source_schema=$1 AND subscriber=$2', ['identity', name]);
    await pool.query('DELETE FROM platform.event_trace_context WHERE source_schema=$1 AND event_id=$2', ['identity', eventId ?? randomUUID()]);
    await pool.query('DELETE FROM identity.outbox WHERE id=$1', [eventId ?? randomUUID()]);
    await pool.query('DELETE FROM platform.event_sequences WHERE source_schema=$1 AND aggregate_id=$2', ['identity', aggregate]);
    await pool.query(`DROP TABLE IF EXISTS public."${table}"`);
    await pool.end();
    if (redis.status === 'ready') await redis.quit();
    else redis.disconnect();
    await sdk.shutdown();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
