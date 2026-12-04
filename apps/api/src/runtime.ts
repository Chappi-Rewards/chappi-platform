import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { Pool } from 'pg';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { AppModule, configureGateway } from './app.js';
import { RelayLifecycle, ready } from './lifecycle.js';
import { JsonLogger, log } from './logging.js';

export async function startApi(sdk: Pick<NodeSDK, 'shutdown'>): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!databaseUrl || !redisUrl) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000, query_timeout: 2000 });
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', (error) => log('error', 'Redis connection error', { error: String(error) }));
  const relay = new RelayLifecycle(pool);
  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  try {
    await pool.query('SELECT 1');
    await redis.connect();
    await redis.ping();
    app = await NestFactory.create(AppModule, { logger: new JsonLogger() });
    const express: {
      get(path: string, handler: (request: unknown, response: {
        status(code: number): { json(body: unknown): void };
      }) => void): void;
    } = app.getHttpAdapter().getInstance();
    express.get('/health', (_request, response) => response.status(200).json({ status: 'ok' }));
    express.get('/ready', (_request, response) => {
      void ready(pool, redis, relay).then((up) => response.status(up ? 200 : 503).json({ ready: up }));
    });
    configureGateway(app, pool, redis, undefined, process.env.TRUSTED_PROXY_CIDRS);
    relay.start();
    const close = async () => {
      await relay.stop();
      await app?.close();
      await Promise.all([pool.end(), redis.quit()]);
      await sdk.shutdown();
    };
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      void close().catch((error: unknown) => {
        log('error', 'API shutdown failed', { error: String(error) });
        process.exitCode = 1;
      });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    await app.listen(Number(process.env.PORT ?? 3000));
  } catch (error) {
    await relay.stop();
    if (app) await app.close();
    await Promise.allSettled([pool.end(), redis.quit()]);
    throw error;
  }
}
