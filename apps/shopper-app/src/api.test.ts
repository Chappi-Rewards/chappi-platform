import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.chappi.test/';
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});

import {
  api,
  ApiError,
  idempotencyKey,
  onSessionChange,
  readSession,
} from './api';

type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

// A pretend Chappi API: each answer is matched to the next call in order.
function serve(answers: [number, unknown][]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (
        url: string,
        init: {
          method: string;
          headers: Record<string, string>;
          body?: string;
        },
      ) => {
        calls.push({
          url,
          method: init.method,
          headers: init.headers,
          body: init.body ? JSON.parse(init.body) : undefined,
        });
        const [status, body] = answers.shift() ?? [500, {}];
        return { ok: status < 300, status, json: async () => body };
      },
    ),
  );
  return calls;
}

const me = {
  id: 'u-1',
  phone: '+2348031234567',
  name: 'Amina Bello',
  roles: ['shopper'],
  language: 'ha',
};

describe('the shopper app on the Chappi API', () => {
  const changes: unknown[] = [];
  beforeEach(() => {
    changes.length = 0;
    onSessionChange((s) => changes.push(s));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('signs in with a code and loads the points', async () => {
    const calls = serve([
      [202, { sentTo: '+234803****567' }],
      [201, { token: 't-1', refreshToken: 'r-1', me }],
      [200, { points: 69, valueKobo: 6_900 }],
    ]);
    await api.sendCode('+2348031234567');
    const signedIn = await api.signIn('+2348031234567', '482913');
    expect(signedIn).toEqual({
      session: { token: 't-1', refreshToken: 'r-1' },
      account: {
        id: 'u-1',
        phone: '+2348031234567',
        name: 'Amina Bello',
        points: 69,
        language: 'ha',
      },
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.chappi.test/v1/auth/codes',
      'POST https://api.chappi.test/v1/auth/sessions',
      'GET https://api.chappi.test/v1/me/points',
    ]);
    expect(calls[1].body).toEqual({ phone: '+2348031234567', code: '482913' });
    expect(calls[1].headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls[2].headers.Authorization).toBe('Bearer t-1');
    expect(calls[2].headers['Idempotency-Key']).toBeUndefined();
  });

  it('renews an expired token once and keeps the new session', async () => {
    const calls = serve([
      [401, { error: 'token_expired', message: 'Sign in again' }],
      [201, { token: 't-2', refreshToken: 'r-2', me }],
      [200, me],
      [200, { points: 12, valueKobo: 1_200 }],
    ]);
    const session = { token: 't-1', refreshToken: 'r-1' };
    expect(await api.account(session)).toMatchObject({
      points: 12,
      name: 'Amina Bello',
    });
    expect(calls[1]).toMatchObject({
      url: 'https://api.chappi.test/v1/auth/refresh',
      body: { refreshToken: 'r-1' },
    });
    expect(calls[2].headers.Authorization).toBe('Bearer t-2');
    expect(changes).toEqual([{ token: 't-2', refreshToken: 'r-2' }]);
    expect(session).toEqual({ token: 't-2', refreshToken: 'r-2' });
  });

  it('ends the session when the refresh token no longer works', async () => {
    serve([
      [401, { error: 'token_expired', message: 'Sign in again' }],
      [401, { error: 'invalid_refresh', message: 'Sign in again' }],
    ]);
    await expect(
      api.account({ token: 't-1', refreshToken: 'used' }),
    ).rejects.toMatchObject({ status: 401 });
    expect(changes).toEqual([null]);
  });

  it('claims a sale QR and names the shop, and still confirms if the shop name cannot load', async () => {
    const calls = serve([
      [
        200,
        {
          id: 's-1',
          storeId: 'st-1',
          status: 'verified',
          totalKobo: 345_000,
          pointsEarned: 34,
          brandPointsEarned: 10,
        },
      ],
      [200, { id: 'st-1', name: 'Mallam Sani Provisions' }],
      [
        200,
        {
          id: 's-2',
          storeId: 'st-2',
          status: 'verified',
          totalKobo: 1_000,
          pointsEarned: 0,
          brandPointsEarned: 0,
        },
      ],
      [500, {}],
    ]);
    const session = { token: 't-1', refreshToken: 'r-1' };
    expect(await api.claimSale(session, 'qr-token')).toEqual({
      storeName: 'Mallam Sani Provisions',
      totalKobo: 345_000,
      points: 44,
      pointsRedeemed: 0,
      amountDueKobo: 345_000,
    });
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.chappi.test/v1/sale-claims',
      body: { token: 'qr-token', payWithPoints: false },
    });
    expect(await api.claimSale(session, 'qr-2')).toEqual({
      storeName: '',
      totalKobo: 1_000,
      points: 0,
      pointsRedeemed: 0,
      amountDueKobo: 1_000,
    });
  });

  it('shows the points history and passes the API message on refusal', async () => {
    serve([
      [
        200,
        {
          items: [
            {
              id: 'x',
              points: 69,
              kind: 'sale_rewards',
              description: 'Points earned on a purchase',
              storeId: 'st-1',
              at: '2026-12-16T10:00:00.000Z',
            },
          ],
          nextCursor: null,
        },
      ],
      [
        409,
        {
          error: 'already_claimed',
          message: 'This sale has already been claimed',
        },
      ],
    ]);
    const session = { token: 't-1', refreshToken: 'r-1' };
    expect(await api.history(session)).toEqual({
      entries: [
        {
          id: 'x',
          points: 69,
          description: 'Points earned on a purchase',
          createdAt: '2026-12-16T10:00:00.000Z',
          kind: 'sale_rewards',
          storeId: 'st-1',
        },
      ],
    });
    const refused = await api.claimSale(session, 'qr').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({
      status: 409,
      code: 'already_claimed',
      message: 'This sale has already been claimed',
    });
  });

  it('signs out with the refresh token, and says so plainly when offline', async () => {
    const calls = serve([[200, { signedOut: true }]]);
    await api.signOut({ token: 't-1', refreshToken: 'r-1' });
    expect(calls[0]).toMatchObject({
      url: 'https://api.chappi.test/v1/auth/sign-out',
      body: { refreshToken: 'r-1' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    await expect(api.sendCode('+2348031234567')).rejects.toThrow(
      'Cannot reach Chappi',
    );
  });

  it('reads only a session this app saved; an old app token means signing in again', () => {
    expect(
      readSession(JSON.stringify({ token: 't', refreshToken: 'r' })),
    ).toEqual({ token: 't', refreshToken: 'r' });
    expect(readSession('eyJhbGciOiJIUzI1NiJ9.old.token')).toBeNull();
    expect(readSession(JSON.stringify({ token: 't' }))).toBeNull();
    expect(readSession(null)).toBeNull();
  });

  it('makes write keys in the UUID shape the API expects', () => {
    const key = idempotencyKey();
    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(idempotencyKey()).not.toBe(key);
  });
});
