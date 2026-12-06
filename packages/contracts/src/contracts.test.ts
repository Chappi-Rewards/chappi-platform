import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFER_CONFIRMATION_EXPIRY_DAYS } from '../../config/params.js';
import contract from '../openapi.json' with { type: 'json' };
import { problems, type Schema } from './check.js';
import { apiMode, createApi } from './client.js';
import { seed } from './mock/fixtures.js';
import { createMockFetch, handlers, routes } from './mock/router.js';

const root = contract as unknown as {
  components: { schemas: Record<string, Schema> };
};
const NOW = new Date('2026-12-06T08:00:00Z');

// One working request per operation. A new route in the contract fails this test until it has
// an example here and a handler in the mock.
const EXAMPLES: Record<string, { path: string; body?: unknown }> = {
  getMe: { path: '/v1/me' },
  setMyLanguage: { path: '/v1/me/language', body: { language: 'ha' } },
  getStore: { path: '/v1/stores/st-alhaji-musa' },
  listStoreOffers: {
    path: '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
  },
  searchProducts: { path: '/v1/catalogue/products?barcode=2000000000015' },
};

type Operation = {
  responses: Record<
    string,
    { content?: { 'application/json': { schema: Schema } } }
  >;
};

function operation(path: string, method: string): Operation {
  return (contract.paths as Record<string, Record<string, Operation>>)[path][
    method
  ];
}

async function call(
  mock: typeof fetch,
  method: string,
  path: string,
  body?: unknown,
  key = 'key-12345',
) {
  const init: RequestInit = { method: method.toUpperCase() };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    };
  }
  const response = await mock(`http://mock.chappi${path}`, init);
  return { status: response.status, body: await response.json() };
}

describe('mock server', () => {
  it('has a handler and an example for every operation in the contract, and nothing extra', () => {
    const ids = routes.map((r) => r.operationId).sort();
    expect(Object.keys(handlers).sort()).toEqual(ids);
    expect(Object.keys(EXAMPLES).sort()).toEqual(ids);
  });

  it('answers every route with data that matches the contract', async () => {
    for (const [template, methods] of Object.entries(contract.paths)) {
      for (const [method, op] of Object.entries(
        methods as Record<string, { operationId: string }>,
      )) {
        const example = EXAMPLES[op.operationId];
        const reply = await call(
          createMockFetch({ now: () => NOW }),
          method,
          example.path,
          example.body,
        );
        expect(reply.status, op.operationId).toBe(200);
        const schema = operation(template, method).responses['200'].content![
          'application/json'
        ].schema;
        expect(problems(reply.body, schema, root), op.operationId).toEqual([]);
      }
    }
  });

  it('seeds data that matches the contract', () => {
    const data = seed(NOW);
    expect(
      problems(data.me, { $ref: '#/components/schemas/Me' }, root),
    ).toEqual([]);
    for (const s of data.stores)
      expect(problems(s, { $ref: '#/components/schemas/Store' }, root)).toEqual(
        [],
      );
    for (const p of data.products)
      expect(
        problems(p, { $ref: '#/components/schemas/Product' }, root),
      ).toEqual([]);
    for (const o of data.offers)
      expect(problems(o, { $ref: '#/components/schemas/Offer' }, root)).toEqual(
        [],
      );
    expect(data.stores.map((s) => s.city).sort()).toEqual([
      'abuja',
      'kaduna',
      'kano',
    ]);
  });

  it('hides offers left unconfirmed past the limit, and pages', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const shown = await call(mock, 'get', '/v1/stores/st-alhaji-musa/offers');
    const all = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?includeHidden=true',
    );
    expect(all.body.items).toHaveLength(7);
    expect(shown.body.items).toHaveLength(6);
    const stale = all.body.items.filter((o: { hidden: boolean }) => o.hidden);
    expect(stale.map((o: { product: { id: string } }) => o.product.id)).toEqual(
      ['p-soap'],
    );
    expect(Date.parse(stale[0].lastConfirmedAt)).toBeLessThan(
      NOW.getTime() - OFFER_CONFIRMATION_EXPIRY_DAYS * 86_400_000,
    );
    const first = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?limit=4',
    );
    expect(first.body.nextCursor).toBe('4');
    const second = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?limit=4&cursor=4',
    );
    expect(second.body.items).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
    const malt = await call(
      mock,
      'get',
      '/v1/stores/st-alhaji-musa/offers?q=sunrise%20malt',
    );
    expect(malt.body.items).toHaveLength(1);
  });

  it('answers errors as the contract documents them', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const check = (reply: { status: number; body: unknown }) =>
      expect(
        problems(reply.body, { $ref: '#/components/schemas/Error' }, root),
      ).toEqual([]);
    const missing = await call(mock, 'get', '/v1/stores/nope');
    expect(missing.status).toBe(404);
    check(missing);
    expect((await call(mock, 'get', '/v1/stores/nope/offers')).status).toBe(
      404,
    );
    expect(
      (await call(mock, 'get', '/v1/catalogue/products?barcode=12ab')).status,
    ).toBe(400);
    expect(
      (await call(mock, 'put', '/v1/me/language', { language: 'English' }))
        .status,
    ).toBe(400);
    expect((await call(mock, 'get', '/v1/unknown')).body.error).toBe(
      'no_route',
    );
    const out = await call(
      createMockFetch({ signedIn: false }),
      'get',
      '/v1/me',
    );
    expect(out.status).toBe(401);
    check(out);
    const bad = await mock('http://mock.chappi/v1/me/language', {
      method: 'PUT',
      headers: { 'Idempotency-Key': 'key-abcdef' },
      body: '{not json',
    });
    expect(bad.status).toBe(400);
  });

  it('enforces idempotency keys on writes like the gateway', async () => {
    const mock = createMockFetch({ now: () => NOW });
    const noKey = await mock('http://mock.chappi/v1/me/language', {
      method: 'PUT',
      body: '{"language":"ha"}',
    });
    expect(noKey.status).toBe(400);
    const first = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'ha' },
      'same-key-1',
    );
    const again = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'ha' },
      'same-key-1',
    );
    expect(again).toEqual(first);
    const reused = await call(
      mock,
      'put',
      '/v1/me/language',
      { language: 'en' },
      'same-key-1',
    );
    expect(reused.status).toBe(409);
    expect((await call(mock, 'get', '/v1/me')).body.language).toBe('ha');
  });

  it('finds products by barcode or words', async () => {
    const mock = createMockFetch();
    const byCode = await call(
      mock,
      'get',
      '/v1/catalogue/products?barcode=2000000000022',
    );
    expect(byCode.body.items.map((p: { name: string }) => p.name)).toEqual([
      'Dairyland Evaporated Milk',
    ]);
    const byWords = await call(
      mock,
      'get',
      '/v1/catalogue/products?q=kano&limit=5',
    );
    expect(byWords.body.items).toHaveLength(1);
  });
});

describe('typed client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('switches between mock and live with one setting', () => {
    expect(apiMode(undefined)).toBe('mock');
    expect(apiMode('mock')).toBe('mock');
    expect(apiMode('live')).toBe('live');
    expect(() => apiMode('staging')).toThrow(RangeError);
    expect(() => createApi({ mode: 'live' })).toThrow(/baseUrl/);
  });

  it('calls the mock with types and adds an idempotency key to every write', async () => {
    const api = createApi({
      mode: 'mock',
      mock: { now: () => NOW },
      newKey: () => 'generated-key-1',
    });
    const me = await api.GET('/v1/me');
    expect(me.data?.name).toBe('Musa Abdullahi');
    const saved = await api.PUT('/v1/me/language', {
      params: { header: { 'Idempotency-Key': 'caller-key-1' } },
      body: { language: 'ha' },
    });
    expect(saved.data?.language).toBe('ha');
    const store = await api.GET('/v1/stores/{storeId}', {
      params: { path: { storeId: 'st-dala' } },
    });
    expect(store.data?.city).toBe('kano');
    const missing = await api.GET('/v1/stores/{storeId}', {
      params: { path: { storeId: 'nope' } },
    });
    expect(missing.error?.error).toBe('not_found');
  });

  it('sends live requests to the base URL with the token and a generated key', async () => {
    const seen: Request[] = [];
    vi.stubGlobal('fetch', async (request: Request) => {
      seen.push(request);
      return new Response(
        JSON.stringify({
          id: 'u',
          phone: '+2348030000001',
          name: 'n',
          roles: [],
          language: 'en',
          storeIds: [],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });
    const api = createApi({
      mode: 'live',
      baseUrl: 'https://api.chappi.store',
      token: () => 'tkn',
      newKey: () => 'generated-key-2',
    });
    // The contract requires the header; a cast shows the client fills it in when a caller omits it.
    await api.PUT('/v1/me/language', { body: { language: 'en' } } as never);
    expect(seen[0].url).toBe('https://api.chappi.store/v1/me/language');
    expect(seen[0].headers.get('Idempotency-Key')).toBe('generated-key-2');
    expect(seen[0].headers.get('Authorization')).toBe('Bearer tkn');
  });
});

describe('schema checker', () => {
  it('reports what does not match', () => {
    const offer = { $ref: '#/components/schemas/Offer' };
    expect(problems({ storeId: 's' }, offer, root)).toContain(
      '$.product: missing',
    );
    const wrong = { ...seed(NOW).offers[0], priceKobo: 12.5, extra: true };
    expect(problems(wrong, offer, root)).toEqual([
      '$.priceKobo: expected integer, got number',
      '$.extra: not in contract',
    ]);
    expect(problems('x', { $ref: '#/components/schemas/Nope' }, root)).toEqual([
      '$: unknown schema #/components/schemas/Nope',
    ]);
    expect(problems(-1, { type: 'integer', minimum: 0 }, root)).toEqual([
      '$: below 0',
    ]);
    expect(
      problems(
        'zz',
        { type: 'string', enum: ['a'], pattern: '^a$', maxLength: 1 },
        root,
      ),
    ).toHaveLength(3);
  });
});
