import { context, trace, TraceFlags } from '@opentelemetry/api';
import { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { RelayLifecycle, ready } from '../apps/api/src/lifecycle.js';
import { log } from '../apps/api/src/logging.js';

describe('readiness and logging', () => {
  it('is ready only while the relay, PostgreSQL and Redis are available', async () => {
    let databaseUp = true;
    let redisUp = true;
    const database = { query: async () => {
      if (!databaseUp) throw new Error('database unavailable');
    } };
    const redis = {
      status: 'ready',
      ping: async () => {
        if (!redisUp) throw new Error('Redis unavailable');
        return 'PONG';
      },
    };
    const relay = { running: false };
    expect(await ready(database, redis, relay)).toBe(false);
    relay.running = true;
    expect(await ready(database, redis, relay)).toBe(true);
    databaseUp = false;
    expect(await ready(database, redis, relay)).toBe(false);
    databaseUp = true;
    redisUp = false;
    expect(await ready(database, redis, relay)).toBe(false);
    redis.status = 'reconnecting';
    expect(await ready(database, redis, relay)).toBe(false);
  });

  it('starts and cleanly stops relay workers', async () => {
    const pool = new Pool();
    const relay = new RelayLifecycle(pool);
    expect(relay.running).toBe(false);
    relay.start();
    expect(relay.running).toBe(true);
    expect(() => relay.start()).toThrow('already started');
    await relay.stop();
    expect(relay.running).toBe(false);
    await pool.end();
  });

  it('writes JSON logs with the active trace id or null', () => {
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const traceId = '1234567890abcdef1234567890abcdef';
    const active = trace.setSpanContext(context.active(), {
      traceId, spanId: '1234567890abcdef', traceFlags: TraceFlags.SAMPLED,
    });
    const activeContext = vi.spyOn(context, 'active').mockReturnValueOnce(active);
    log('info', 'test');
    log('info', 'outside');
    expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({ level: 'info', traceId });
    expect(JSON.parse(String(output.mock.calls[1][0]))).toMatchObject({ level: 'info', traceId: null });
    activeContext.mockRestore();
    output.mockRestore();
  });
});
