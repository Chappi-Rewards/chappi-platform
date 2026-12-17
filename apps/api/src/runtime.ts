import 'reflect-metadata';
import { createHmac, randomBytes } from 'node:crypto';
import { SIGN_IN_CODE_DIGITS } from '../../../packages/config/params.js';
import { NestFactory } from '@nestjs/core';
import Redis from 'ioredis';
import { Pool, type PoolClient } from 'pg';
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
import { inboxModule, NotificationsSaleCode, NotificationsSendCode, NotificationsService, type ContactBook } from './modules/notifications/index.js';
import { orders } from './modules/orders/index.js';
import { support } from './modules/support/index.js';
import { loadStagingDemo, stagingDemo } from './staging-demo.js';
import { supply } from './modules/supply/index.js';
import { DatabasePhotoStore, field } from './modules/field/index.js';
import { ops } from './modules/ops/index.js';
import { credit, FakeCreditPartner, type CreditPartner } from './modules/credit/index.js';
import { campaigns, CAMPAIGNS_RISK_SUBSCRIBER, CAMPAIGNS_SALES_SUBSCRIBER } from './modules/campaigns/index.js';
import { bills, FakeBillsPartner, type BillsPartner } from './modules/bills/index.js';
import { FakePaymentPartner, money, payments, PAYMENTS_ORDERS_SUBSCRIBER, type PaymentPartner } from './modules/payments/index.js';
import { barcodeRegistry, catalogueSearch, channelAdapters } from './adapters.js';
import { registerSubscriber, type Subscriber } from './events.js';
import {
  catalogue,
  CATALOGUE_SEED,
  loadCatalogueSeed,
  SEARCH_SUBSCRIBER,
  SearchIndexer,
  searchSubscriber,
} from './modules/catalogue/index.js';
import { ledger, ledgerModule, LEDGER_RISK_SUBSCRIBER, LEDGER_SALES_SUBSCRIBER, rewards } from './modules/ledger/index.js';
import { fraud, FRAUD_SUBSCRIBER } from './modules/fraud/index.js';
import { offers, OFFERS_SALES_SUBSCRIBER, OFFERS_SUBSCRIBER } from './modules/offers/index.js';
import { FakeSaleCodeSender, qrKeyFrom, verification, type SaleCodeSender } from './modules/verification/index.js';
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

// The bank for shop accounts and one-time order accounts (Payrep, DECISIONS.md, Option 2).
// PAYMENT_PARTNER=payrep needs Payrep's API documentation and keys first; until then the fake
// runs outside production, signing callbacks with PAYMENT_CALLBACK_SECRET.
export function paymentPartner(env: Record<string, string | undefined>): PaymentPartner {
  const choice = env.PAYMENT_PARTNER ?? 'fake';
  if (choice === 'fake' && env.NODE_ENV !== 'production') {
    const secret = env.PAYMENT_CALLBACK_SECRET ? Buffer.from(env.PAYMENT_CALLBACK_SECRET, 'base64') : randomBytes(32);
    return new FakePaymentPartner(secret);
  }
  throw new Error(`PAYMENT_PARTNER=${choice} is not available`);
}

// The bills aggregator. BILLS_PARTNER names a live adapter once the aggregator's API
// documentation and keys arrive; until then the fake runs outside production.
export function billsPartner(env: Record<string, string | undefined>): BillsPartner {
  const choice = env.BILLS_PARTNER ?? 'fake';
  if (choice === 'fake' && env.NODE_ENV !== 'production') return new FakeBillsPartner();
  throw new Error(`BILLS_PARTNER=${choice} is not available`);
}

// The till's sale codes go the same way as sign-in codes (SEND_CODE_ADAPTER).
export function saleCodeAdapter(env: Record<string, string | undefined>, notifications?: NotificationsService): SaleCodeSender {
  const choice = env.SEND_CODE_ADAPTER ?? 'fake';
  if (choice === 'notifications' && notifications) return new NotificationsSaleCode(notifications);
  if (choice === 'fake' && env.NODE_ENV !== 'production') return new FakeSaleCodeSender();
  throw new Error(`SEND_CODE_ADAPTER=${choice} is not available`);
}

// The finance partner for stock and growth credit (Sterling, DECISIONS.md Option 2). CREDIT_PARTNER=sterling
// needs its lending API documentation and keys; until then the fake runs outside production.
export function creditPartner(env: Record<string, string | undefined>): CreditPartner {
  const choice = env.CREDIT_PARTNER ?? 'fake';
  if (choice === 'fake' && env.NODE_ENV !== 'production') return new FakeCreditPartner();
  throw new Error(`CREDIT_PARTNER=${choice} is not available`);
}

// Staging sign-in for testers while no SMS partner is connected: STAGING_TEST_PHONES (comma
// separated, +234 and 10 digits) all get STAGING_TEST_CODE. Refused in production.
export function stagingTesters(env: Record<string, string | undefined>): { phones: string[]; code: string } | undefined {
  const phones = (env.STAGING_TEST_PHONES ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (!phones.length) return undefined;
  if (env.NODE_ENV === 'production') throw new Error('STAGING_TEST_PHONES is not available in production');
  const code = env.STAGING_TEST_CODE ?? '';
  if (!new RegExp(`^\\d{${SIGN_IN_CODE_DIGITS}}$`).test(code)) throw new Error(`STAGING_TEST_CODE must be ${SIGN_IN_CODE_DIGITS} digits`);
  if (phones.some((p) => !/^\+234\d{10}$/.test(p))) throw new Error('STAGING_TEST_PHONES must be +234 and 10 digits each');
  return { phones, code };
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
  // The catalogue's search subscriber queues products for the index on every product event.
  const subscribers: Record<string, Subscriber[]> = { catalogue: [searchSubscriber], verification: [], risk: [], orders: [] };
  const relay = new RelayLifecycle(pool, subscribers);
  const search = catalogueSearch(process.env, pool);
  const indexer = new SearchIndexer(pool, search);
  let indexing: NodeJS.Timeout | undefined;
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
    testers: stagingTesters(process.env),
  });
  book.contacts = users.service;
  const books = ledger();
  const products = catalogue({
    pool,
    registry: barcodeRegistry(process.env),
    search,
    // Store names come from Offers and stock, made just below.
    stores: { nameOf: (storeId) => shops.service.nameOf(storeId) },
    storeOf: async (caller) => caller.storeId ?? (await users.service.meForRead(caller)).storeIds[0] ?? null,
    brandsOf: (caller) => users.service.brandIdsOf(caller.id),
    ledger: books,
  });
  const shops = offers({
    pool,
    products: products.service,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
  });
  subscribers.catalogue.push(shops.subscriber);
  const risk = fraud({ pool, stock: shops.service, stores: shops.service });
  subscribers.verification.push(shops.salesSubscriber, risk.subscriber);
  const sales = verification({
    pool,
    qrKey: qrKeyFrom(process.env),
    codes: saleCodeAdapter(process.env, notifications),
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    pricing: shops.service,
    stores: shops.service,
    shoppers: users.service,
  });
  // Rewards post after the fraud check and come off when a sale is reversed or clawed back.
  const posting = rewards({ ledger: books, rates: shops.service, stores: shops.service, receipts: notifications });
  subscribers.verification.push(posting.salesSubscriber);
  subscribers.risk.push(posting.riskSubscriber);
  // The shopper's shopping list, priced from live offers, and the in-app inbox.
  // Pickup orders: handover codes are keyed from the sale QR key, so no new secret is needed.
  const qrKey = qrKeyFrom(process.env);
  const lists = orders({
    pool,
    products: products.service,
    prices: shops.service,
    offers: shops.service,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    sales: sales.service,
    codeKey: createHmac('sha256', qrKey).update('orders.handover').digest(),
  });
  const inbox = inboxModule(pool);
  const partner = paymentPartner(process.env);
  // Brand campaigns: funded through the brand's wallet account at the partner bank; rewards
  // follow Fraud's clearance and come off when a sale is reversed or clawed back.
  const brandCampaigns = campaigns({
    pool,
    brandsOf: (caller) => users.service.brandIdsOf(caller.id),
    claims: products.claims,
    products: products.service,
    stores: shops.service,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    saleLines: (db, saleId) => sales.service.saleLines(db, saleId),
    wallets: partner,
    ledger: books,
  });
  subscribers.verification.push(brandCampaigns.salesSubscriber);
  subscribers.risk.push(brandCampaigns.riskSubscriber);
  // Store money and the daily payout run, approved by two finance staff before it is sent.
  const storeMoney = money({
    pool,
    partner,
    cipher: lookup,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    stores: { nameOf: (db, storeId) => shops.service.nameOf(storeId, db) },
    repayFromPayout: (client, input) => lending.service.repayFromPayout(client, input),
    holds: async () => (await risk.cases.list('holding')).items.map((c) => ({ storeId: c.storeId, heldKobo: c.heldKobo })),
    ledger: books,
  });
  // Stock and growth credit from the finance partner, on what each module knows of the store.
  const lending = credit({
    pool,
    partner: creditPartner(process.env),
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    facts: async (db, storeId, at) => {
      const store = await shops.service.creditFacts(db, storeId);
      const months = (await books.merchantMonths(db, storeId)).slice(0, 3);
      const purchases = await restock.service.creditFacts(db, storeId, at);
      return {
        openedAt: store.openedAt,
        missedConfirmations: store.missedConfirmations,
        weeksWithSales: await sales.service.weeksWithSales(db, storeId, 8, at),
        averageMonthlySalesKobo: months.length ? Math.floor(months.reduce((sum, m) => sum + m.salesKobo, 0) / months.length) : 0,
        averageMonthlyRedemptions: await books.monthlyRedemptions(db, storeId, at),
        fraudFlagBps: await risk.cases.flagRateBps(db, storeId, at),
        orderAcceptanceBps: await lists.pickup.acceptanceBps(db, storeId, at),
        ...purchases,
      };
    },
    suppliersOf: (db, storeId) => restock.service.linkedSuppliers(db, storeId),
    ledger: books,
  });
  const stockCredit = { available: (db: Pool | PoolClient, storeId: string) => lending.service.available(db, storeId), draw: lending.service.draw.bind(lending.service) };
  // Restock orders between stores and the distributors that serve them.
  const restock = supply({
    pool,
    suppliersOf: (caller) => users.service.supplierIdsOf(caller.id),
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    stores: shops.service,
    products: products.service,
    sales: {
      unitsSold: (db, storeId, productId, since) => sales.service.unitsSold(db, storeId, productId, since),
      storeActivity: (db, storeId) => sales.service.storeActivity(db, storeId),
    },
    credit: stockCredit,
    campaigns: brandCampaigns.service,
    ledger: books,
  });
  // Field operations: onboarding makes the store, which goes live when the owner is set up.
  const fieldOps = field({
    pool,
    photos: new DatabasePhotoStore(process.env.PUBLIC_API_URL ?? process.env.RENDER_EXTERNAL_URL ?? ''),
    identity: users.service,
    stores: shops.service,
    sales: sales.service,
    payoutAccount: (db, storeId) => storeMoney.service.hasAccount(db, storeId),
    distributorsIn: (db, city) => restock.service.signedIn(db, city),
  });
  // The Ops console's people screens.
  const opsConsole = ops({
    pool,
    people: users.service,
    requests: users.account,
    stores: shops.service,
    money: books,
    pointsOf: (db, shopperId) => books.pointsOf(db, shopperId),
    creditOwed: (db, storeId) => lending.service.owed(db, storeId),
    openCases: (db, storeId) => risk.cases.openFor(db, storeId),
  });
  // Order payments: held by Chappi until handover, settled to the store, or refunded.
  const pay = payments({
    pool,
    partner,
    walletFunding: (client, notice) => brandCampaigns.service.fundWallet(client, notice),
    orders: lists.pickup,
    approve: (db, userId, approval) => users.account.approveSpending(db, userId, approval as Parameters<typeof users.account.approveSpending>[2]),
    ledger: books,
  });
  subscribers.orders = [pay.ordersSubscriber];
  // Airtime, data, electricity and TV, paid with points or from a store's payout.
  const billing = bills({
    pool,
    partner: billsPartner(process.env),
    cipher: lookup,
    approve: (db, userId, approval) => users.account.approveSpending(db, userId, approval as Parameters<typeof users.account.approveSpending>[2]),
    storeOf: async (caller) => caller.storeId ?? (await users.service.meForRead(caller)).storeIds[0] ?? null,
    roleAt: (db, caller, storeId) => users.staff.storeRole(db, caller, storeId),
    ledger: books,
  });
  // Support tickets from the apps and the ops inbox.
  const help = support({
    pool,
    nameOf: async (caller) => (await users.service.meForRead(caller)).name ?? '',
    storeOf: async (caller) => caller.storeId ?? (await users.service.meForRead(caller)).storeIds[0] ?? null,
    stores: shops.service,
    activity: (db, storeId) => sales.service.storeActivity(db, storeId),
  });
  let delivering: NodeJS.Timeout | undefined;
  let expiring: NodeJS.Timeout | undefined;
  let refunding: NodeJS.Timeout | undefined;
  let campaigning: NodeJS.Timeout | undefined;
  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  try {
    await pool.query('SELECT 1');
    await redis.connect();
    await redis.ping();
    // Fee schedules follow params.ts (a changed price opens a new version from now), and the
    // catalogue team's seed loads.
    // Registered first, so products the seed adds reach the search index.
    await registerSubscriber(pool, 'catalogue', SEARCH_SUBSCRIBER);
    await registerSubscriber(pool, 'catalogue', OFFERS_SUBSCRIBER);
    await registerSubscriber(pool, 'verification', OFFERS_SALES_SUBSCRIBER);
    await registerSubscriber(pool, 'verification', FRAUD_SUBSCRIBER);
    await registerSubscriber(pool, 'verification', LEDGER_SALES_SUBSCRIBER);
    await registerSubscriber(pool, 'risk', LEDGER_RISK_SUBSCRIBER);
    await registerSubscriber(pool, 'orders', PAYMENTS_ORDERS_SUBSCRIBER);
    await registerSubscriber(pool, 'verification', CAMPAIGNS_SALES_SUBSCRIBER);
    await registerSubscriber(pool, 'risk', CAMPAIGNS_RISK_SUBSCRIBER);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const opened = await books.syncFeeSchedules(client, new Date());
      await loadCatalogueSeed(client, CATALOGUE_SEED);
      const demo = stagingDemo(process.env);
      if (demo) {
        const loaded = await loadStagingDemo(
          client,
          {
            userForPhone: (c, phone) => users.service.userForPhone(c, phone),
            createStore: (c, input) => shops.service.createStore(c, input),
            fundWallet: async (c, brandId, amountKobo, reference) => {
              await brandCampaigns.service.openWallet(c, brandId);
              return brandCampaigns.service.fundWallet(c, { reference: `wallet:${brandId}`, partnerRef: reference, amountKobo, paidAt: new Date(), partner: 'staging' });
            },
          },
          demo,
        );
        log('info', 'Staging demo loaded', loaded);
      }
      await client.query('COMMIT');
      if (opened.length) log('info', 'Fee schedules updated from params.ts', { opened });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    app = await NestFactory.create(appModule([users.module, ledgerModule(books, pool), products.module, shops.module, sales.module, risk.module, lists.module, inbox.module, pay.module, billing.module, help.module, brandCampaigns.module, storeMoney.module, restock.module, lending.module, fieldOps.module, opsConsole.module]), { logger: new JsonLogger() });
    const express: {
      get(path: string, handler: (request: unknown, response: {
        status(code: number): { json(body: unknown): void };
      }) => void): void;
    } = app.getHttpAdapter().getInstance();
    // Field photos kept by the database photo store (staging); production serves them from storage.
    const photos = app.getHttpAdapter().getInstance() as {
      get(path: string, handler: (request: { params: { file: string } }, response: { status(code: number): { end(): void }; type(t: string): { send(b: Buffer): void } }) => void): void;
    };
    photos.get('/photos/:file', (request, response) => {
      void fieldOps.service.photo(pool, request.params.file.replace(/\.jpg$/, '')).then(
        (data) => (data ? response.type('image/jpeg').send(data) : response.status(404).end()),
        () => response.status(404).end(),
      );
    });
    express.get('/health', (_request, response) => response.status(200).json({ status: 'ok' }));
    express.get('/ready', (_request, response) => {
      void ready(pool, redis, relay).then((up) => response.status(up ? 200 : 503).json({ ready: up }));
    });
    configureGateway(app, pool, redis, users.authenticator, process.env.TRUSTED_PROXY_CIDRS, process.env.WEB_APP_ORIGINS);
    relay.start();
    // Sends queued products to the search index every couple of seconds.
    indexing = setInterval(() => {
      indexer.indexOnce().catch((error: unknown) => log('error', 'Search indexing failed', { error: String(error) }));
    }, 2000);
    indexing.unref();
    // Sends queued notifications (sale receipts) every few seconds.
    delivering = setInterval(() => {
      notifications.sendQueued().catch((error: unknown) => log('error', 'Notification delivery failed', { error: String(error) }));
    }, 5000);
    delivering.unref();
    // Cancels and refunds pickup orders the store did not accept in time.
    expiring = setInterval(() => {
      void (async () => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const ended = await lists.pickup.expireUnaccepted(client);
          await client.query('COMMIT');
          if (ended.length) log('info', 'Unaccepted orders cancelled', { orders: ended.length });
        } catch (error) {
          await client.query('ROLLBACK');
          log('error', 'Order expiry failed', { error: String(error) });
        } finally {
          client.release();
        }
      })();
    }, 15_000);
    expiring.unref();
    // Sends queued order refunds through the payment partner.
    refunding = setInterval(() => {
      pay.orders.sendRefunds().catch((error: unknown) => log('error', 'Refunds failed', { error: String(error) }));
    }, 30_000);
    refunding.unref();
    // Campaigns go live and end on their dates; held store bonuses are released after the hold.
    campaigning = setInterval(() => {
      void (async () => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const settled = await brandCampaigns.service.settleAll(client);
          const released = await brandCampaigns.service.releaseBonuses(client);
          await fieldOps.service.scheduleAudits(client);
          // Yesterday's payout run, built once and left for two approvals.
          await storeMoney.service.buildRun(client, new Date(Date.now() - 23 * 3_600_000).toISOString().slice(0, 10));
          await client.query('COMMIT');
          if (settled || released) log('info', 'Campaigns settled', { campaigns: settled, bonuses: released });
        } catch (error) {
          await client.query('ROLLBACK');
          log('error', 'Campaign settling failed', { error: String(error) });
        } finally {
          client.release();
        }
      })();
    }, 60_000);
    campaigning.unref();
    const close = async () => {
      clearInterval(indexing);
      clearInterval(delivering);
      clearInterval(expiring);
      clearInterval(refunding);
      clearInterval(campaigning);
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
