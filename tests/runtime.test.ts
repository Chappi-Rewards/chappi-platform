import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const routes = new Map<string, (req: unknown, res: unknown) => void>();
  const client = { query: vi.fn().mockResolvedValue({ rows: [{ version: 1 }] }), release: vi.fn() };
  const pool = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    end: vi.fn().mockResolvedValue(undefined),
    connect: vi.fn().mockResolvedValue(client),
  };
  const redis = {
    status: 'ready', on: vi.fn(), connect: vi.fn().mockResolvedValue(undefined),
    ping: vi.fn().mockResolvedValue('PONG'), quit: vi.fn().mockResolvedValue(undefined),
  };
  const app = {
    getHttpAdapter: () => ({ getInstance: () => ({ get: (path: string, handler: (req: unknown, res: unknown) => void) => routes.set(path, handler) }) }),
    listen: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return { routes, pool, redis, app };
});

vi.mock('pg', () => ({ Pool: class { constructor() { return mocks.pool; } } }));
vi.mock('ioredis', () => ({ default: class { constructor() { return mocks.redis; } } }));
vi.mock('@nestjs/core', () => ({ NestFactory: { create: vi.fn().mockResolvedValue(mocks.app) } }));
vi.mock('../apps/api/src/app.js', () => ({ appModule: vi.fn(() => ({})), configureGateway: vi.fn() }));

import { creditPartner, paymentPartner, saleCodeAdapter, sendCodeAdapter, stagingTesters, startApi } from '../apps/api/src/runtime.js';

const key = Buffer.alloc(32, 7).toString('base64');

describe('API startup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.DATABASE_URL;
    delete process.env.REDIS_URL;
    delete process.env.IDENTITY_FIELD_KEY;
    delete process.env.IDENTITY_LOOKUP_KEY;
    delete process.env.IDENTITY_TOKEN_KEY;
    delete process.env.VERIFICATION_QR_KEY;
  });

  it('starts health and readiness endpoints and drains the relay before closing dependencies', async () => {
    process.env.DATABASE_URL = 'postgres://test';
    process.env.REDIS_URL = 'redis://test';
    process.env.IDENTITY_FIELD_KEY = key;
    process.env.IDENTITY_LOOKUP_KEY = key;
    process.env.IDENTITY_TOKEN_KEY = key;
    process.env.VERIFICATION_QR_KEY = key;
    let shutdown: (() => void) | undefined;
    vi.spyOn(process, 'once').mockImplementation((event, listener) => {
      if (event === 'SIGTERM' && typeof listener === 'function') shutdown = listener as () => void;
      return process;
    });
    const sdk = { shutdown: vi.fn().mockResolvedValue(undefined) };
    await startApi(sdk);
    const responses: { status?: number; body?: unknown } = {};
    const response = {
      status(code: number) {
        responses.status = code;
        return { json(body: unknown) { responses.body = body; } };
      },
    };
    mocks.routes.get('/health')?.(null, response);
    expect(responses).toEqual({ status: 200, body: { status: 'ok' } });
    mocks.routes.get('/ready')?.(null, response);
    await vi.waitFor(() => expect(responses.body).toEqual({ ready: true }));
    expect(responses.status).toBe(200);
    expect(shutdown).toBeDefined();
    shutdown?.();
    await vi.waitFor(() => expect(sdk.shutdown).toHaveBeenCalledOnce());
    expect(mocks.app.close).toHaveBeenCalledOnce();
    expect(mocks.pool.end).toHaveBeenCalledOnce();
    expect(mocks.redis.quit).toHaveBeenCalledOnce();
  });

  it('rejects startup when required connection settings are missing', async () => {
    await expect(startApi({ shutdown: async () => undefined })).rejects.toThrow('DATABASE_URL and REDIS_URL are required');
  });

  it('refuses to start without the identity keys', async () => {
    process.env.DATABASE_URL = 'postgres://test';
    process.env.REDIS_URL = 'redis://test';
    await expect(startApi({ shutdown: async () => undefined })).rejects.toThrow('IDENTITY_FIELD_KEY');
  });

  it('uses the fake credit partner only outside production', () => {
    expect(creditPartner({}).name).toBe('fake');
    expect(() => creditPartner({ NODE_ENV: 'production' })).toThrow(/CREDIT_PARTNER=fake/);
    expect(() => creditPartner({ CREDIT_PARTNER: 'sterling' })).toThrow(/sterling/);
  });

  it('gives listed test phones a fixed sign-in code on staging only', () => {
    expect(stagingTesters({})).toBeUndefined();
    expect(stagingTesters({ STAGING_TEST_PHONES: '+2348030000002, +2348030000003', STAGING_TEST_CODE: '246810' })).toEqual({
      phones: ['+2348030000002', '+2348030000003'],
      code: '246810',
    });
    expect(() => stagingTesters({ STAGING_TEST_PHONES: '+2348030000002', STAGING_TEST_CODE: '1' })).toThrow(/digits/);
    expect(() => stagingTesters({ STAGING_TEST_PHONES: '08030000002', STAGING_TEST_CODE: '246810' })).toThrow(/\+234/);
    expect(() => stagingTesters({ STAGING_TEST_PHONES: '+2348030000002', STAGING_TEST_CODE: '246810', NODE_ENV: 'production' })).toThrow(/production/);
  });

  it('uses the fake payment partner only outside production, and no partner without its adapter', () => {
    expect(paymentPartner({}).name).toBe('fake');
    expect(paymentPartner({ PAYMENT_CALLBACK_SECRET: Buffer.alloc(32, 1).toString('base64') }).name).toBe('fake');
    expect(() => paymentPartner({ NODE_ENV: 'production' })).toThrow('PAYMENT_PARTNER=fake');
    expect(() => paymentPartner({ PAYMENT_PARTNER: 'payrep' })).toThrow('PAYMENT_PARTNER=payrep');
  });

  it('uses the fake code sender only outside production', () => {
    expect(sendCodeAdapter({}).send).toBeTypeOf('function');
    expect(() => sendCodeAdapter({ NODE_ENV: 'production' })).toThrow('SEND_CODE_ADAPTER=fake');
    expect(() => sendCodeAdapter({ SEND_CODE_ADAPTER: 'sms' })).toThrow('SEND_CODE_ADAPTER=sms');
    expect(saleCodeAdapter({}).send).toBeTypeOf('function');
    expect(() => saleCodeAdapter({ NODE_ENV: 'production' })).toThrow('SEND_CODE_ADAPTER=fake');
    expect(() => saleCodeAdapter({ SEND_CODE_ADAPTER: 'notifications' })).toThrow('SEND_CODE_ADAPTER=notifications');
  });
});
