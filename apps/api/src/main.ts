import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { AppModule, configureGateway, trustedProxyCidrs } from './app.js';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!databaseUrl || !redisUrl) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: databaseUrl });
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  redis.on('error', (error) => console.error('Redis connection error', error));
  try {
    await pool.query('SELECT 1');
    await redis.connect();
    await redis.ping();
    const app = await NestFactory.create(AppModule);
    const express: { set(name: string, value: string[]): void } = app.getHttpAdapter().getInstance();
    express.set('trust proxy', trustedProxyCidrs(process.env.TRUSTED_PROXY_CIDRS));
    configureGateway(app, pool, redis);
    const close = async () => {
      await app.close();
      await Promise.all([pool.end(), redis.quit()]);
    };
    process.once('SIGTERM', () => void close().catch(console.error));
    process.once('SIGINT', () => void close().catch(console.error));
    await app.listen(Number(process.env.PORT ?? 3000));
  } catch (error) {
    await Promise.allSettled([pool.end(), redis.quit()]);
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error('API startup failed', error);
  process.exitCode = 1;
});
