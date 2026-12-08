import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { Pool } from 'pg';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { appModule, configureGateway } from './app.js';
import {
  FakeSendCode,
  FieldCipher,
  identity,
  KeycloakKeySource,
  keysFrom,
  type IdentityOptions,
  type SendCode,
} from './modules/identity/index.js';
import { NotificationsSendCode, NotificationsService, type ContactBook } from './modules/notifications/index.js';
import { barcodeRegistry, channelAdapters } from './adapters.js';
import { catalogue, CATALOGUE_SEED, loadCatalogueSeed } from './modules/catalogue/index.js';
import { ledger, ledgerModule } from './modules/ledger/index.js';
import { RelayLifecycle, ready } from './lifecycle.js';
import { JsonLogger, log } from './logging.js';

// Partner adapters are chosen here, at startup, and nowhere else: a module sees only the
// interface. The fake sends nothing and is refused in production.
export function sendCodeAdapter(
  env: Record<string, string | undefined>,
  notifications?: NotificationsService,
): SendCode {
  const choice = env.SEND_CODE_ADAPTER ?? 'fake';
  if (choice === 'notifications' && notifications) return new NotificationsSendCode(notifications);
  if (choice === 'fake' && env.NODE_ENV !== 'production') return new FakeSendCode();
  throw new Error(`SEND_CODE_ADAPTER=${choice} is not available`);
}


// Keycloak signs web users' tokens. Without KEYCLOAK_ISSUER (the realm's URL) only phone
// sign-in is accepted.
export function webSignIn(env: Record<string, string | undefined>): IdentityOptions['web'] {
  const issuer = env.KEYCLOAK_ISSUER?.replace(/\/+$/, '');
  if (!issuer) return undefined;
  if (env.NODE_ENV === 'production' && !issuer.startsWith('https://')) {
    throw new Error('KEYCLOAK_ISSUER must use HTTPS in production');
  }
  const clients = (env.KEYCLOAK_CLIENTS ?? 'ops-console,brand-hub,supplier-portal')
    .split(',')
    .map((client) => client.trim())
    .filter(Boolean);
  return { issuer, clients, keys: new KeycloakKeySource(issuer) };
}

export async function startApi(sdk: Pick<NodeSDK, 'shutdown'>): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!databaseUrl || !redisUrl) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000, query_timeout: 2000 });
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', (error) => log('error', 'Redis connection error', { error: String(error) }));
  const relay = new RelayLifecycle(pool);
  const keys = keysFrom(process.env);
  // Notifications reaches people through Identity, and Identity sends codes through
  // Notifications; the contact book is looked up once both exist.
  const book: { contacts?: ContactBook } = {};
  const lookup = new FieldCipher(keys);
  const notifications = new NotificationsService({
    pool,
    adapters: channelAdapters(process.env),
    contacts: { contactOf: (userId) => book.contacts?.contactOf(userId) ?? Promise.resolve(null) },
    phoneKey: (phone) => lookup.lookup(phone),
  });
  const users = identity({
    pool,
    redis,
    keys,
    sendCode: sendCodeAdapter(process.env, notifications),
    web: webSignIn(process.env),
  });
  book.contacts = users.service;
  const books = ledger();
  const products = catalogue({
    pool,
    registry: barcodeRegistry(process.env),
    // Store names come from Offers and stock (T06).
    stores: { nameOf: async () => null },
    storeOf: async (caller) => caller.storeId ?? (await users.service.meForRead(caller)).storeIds[0] ?? null,
    brandsOf: (caller) => users.service.brandIdsOf(caller.id),
    ledger: books,
  });
  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  try {
    await pool.query('SELECT 1');
    await redis.connect();
    await redis.ping();
    // Fee schedules follow params.ts (a changed price opens a new version from now), and the
    // catalogue team's seed loads.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const opened = await books.syncFeeSchedules(client, new Date());
      await loadCatalogueSeed(client, CATALOGUE_SEED);
      await client.query('COMMIT');
      if (opened.length) log('info', 'Fee schedules updated from params.ts', { opened });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    app = await NestFactory.create(appModule([users.module, ledgerModule(books, pool), products.module]), { logger: new JsonLogger() });
    const express: {
      get(path: string, handler: (request: unknown, response: {
        status(code: number): { json(body: unknown): void };
      }) => void): void;
    } = app.getHttpAdapter().getInstance();
    express.get('/health', (_request, response) => response.status(200).json({ status: 'ok' }));
    express.get('/ready', (_request, response) => {
      void ready(pool, redis, relay).then((up) => response.status(up ? 200 : 503).json({ ready: up }));
    });
    configureGateway(app, pool, redis, users.authenticator, process.env.TRUSTED_PROXY_CIDRS);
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
