import { OFFER_CONFIRMATION_EXPIRY_DAYS } from '../../../config/params.js';
import contract from '../../openapi.json' with { type: 'json' };
import type { components } from '../schema.js';
import { seed, type Seed } from './fixtures.js';

type S = components['schemas'];
type Reply = { status: number; body: unknown };
interface Context {
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  state: Seed;
  now: Date;
}
type Handler = (ctx: Context) => Reply;

const DAY_MS = 86_400_000;
const WRITE_METHODS = new Set(['post', 'put', 'patch', 'delete']);

const error = (status: number, code: string, message: string): Reply => ({
  status,
  body: { error: code, message },
});
const ok = (body: unknown): Reply => ({ status: 200, body });

function page<T>(
  items: T[],
  query: URLSearchParams,
): { items: T[]; nextCursor: string | null } {
  const start = Number(query.get('cursor') ?? '0');
  const limit = Math.min(100, Math.max(1, Number(query.get('limit') ?? '50')));
  const slice = items.slice(start, start + limit);
  return {
    items: slice,
    nextCursor: start + limit < items.length ? String(start + limit) : null,
  };
}

function matches(product: S['Product'], words: string | null): boolean {
  if (!words) return true;
  const text = `${product.brand} ${product.name}`.toLowerCase();
  return words
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
}

// One handler per operationId in openapi.json. A test fails if any operation lacks one.
export const handlers: Record<string, Handler> = {
  getMe: ({ state }) => ok(state.me),

  setMyLanguage: ({ state, body }) => {
    const language = (body as { language?: unknown } | null)?.language;
    if (
      typeof language !== 'string' ||
      !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(language)
    ) {
      return error(
        400,
        'invalid_language',
        'language must be a pack code such as en or ha',
      );
    }
    state.me.language = language;
    return ok(state.me);
  },

  getStore: ({ state, params }) => {
    const store = state.stores.find((s) => s.id === params.storeId);
    return store ? ok(store) : error(404, 'not_found', 'No such store');
  },

  listStoreOffers: ({ state, params, query, now }) => {
    if (!state.stores.some((s) => s.id === params.storeId))
      return error(404, 'not_found', 'No such store');
    const limitMs = OFFER_CONFIRMATION_EXPIRY_DAYS * DAY_MS;
    const offers = state.offers
      .filter(
        (o) =>
          o.storeId === params.storeId && matches(o.product, query.get('q')),
      )
      .map((o) => ({
        ...o,
        hidden: now.getTime() - Date.parse(o.lastConfirmedAt) > limitMs,
      }))
      .filter((o) => query.get('includeHidden') === 'true' || !o.hidden)
      .sort((a, b) => b.lastConfirmedAt.localeCompare(a.lastConfirmedAt));
    return ok(page(offers, query));
  },

  searchProducts: ({ state, query }) => {
    const barcode = query.get('barcode');
    if (barcode !== null && !/^[0-9]{8,14}$/.test(barcode))
      return error(400, 'invalid_barcode', 'Not a GTIN');
    const limit = Math.min(
      100,
      Math.max(1, Number(query.get('limit') ?? '20')),
    );
    const items = state.products
      .filter((p) =>
        barcode ? p.gtin === barcode : matches(p, query.get('q')),
      )
      .slice(0, limit);
    return ok({ items });
  },
};

interface Route {
  method: string;
  pattern: RegExp;
  names: string[];
  operationId: string;
}

export const routes: Route[] = Object.entries(contract.paths).flatMap(
  ([template, operations]) =>
    Object.entries(operations as Record<string, { operationId: string }>).map(
      ([method, operation]) => {
        const names = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
        const pattern = new RegExp(
          `^${template.replace(/\{\w+\}/g, '([^/]+)')}$`,
        );
        return { method, pattern, names, operationId: operation.operationId };
      },
    ),
);

export interface MockOptions {
  now?: () => Date;
  signedIn?: boolean;
}

// A fetch function that answers from the contract and sample data, with no server. Each call
// to createMockFetch starts from fresh data. Writes need an Idempotency-Key, as at the gateway:
// a repeated key returns the first reply, and a reused key with a different request is refused.
export function createMockFetch(options: MockOptions = {}): typeof fetch {
  const now = options.now ?? (() => new Date());
  const state = seed(now());
  const replies = new Map<string, { fingerprint: string; reply: Reply }>();

  async function answer(request: Request): Promise<Reply> {
    const url = new URL(request.url, 'http://mock.chappi');
    const method = request.method.toLowerCase();
    const route = routes.find(
      (r) => r.method === method && r.pattern.test(url.pathname),
    );
    if (!route)
      return error(
        404,
        'no_route',
        `${request.method} ${url.pathname} is not in the contract`,
      );
    if (options.signedIn === false)
      return error(401, 'unauthorised', 'Sign in first');
    const values = url.pathname
      .match(route.pattern)!
      .slice(1)
      .map(decodeURIComponent);
    const params = Object.fromEntries(
      route.names.map((name, i) => [name, values[i]]),
    );
    const text = WRITE_METHODS.has(method) ? await request.text() : '';
    const run = () => {
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        return error(400, 'invalid_json', 'Body is not JSON');
      }
      return handlers[route.operationId]({
        params,
        query: url.searchParams,
        body,
        state,
        now: now(),
      });
    };
    if (!WRITE_METHODS.has(method)) return run();
    const key = request.headers.get('Idempotency-Key');
    if (!key || key.length < 8 || key.length > 200) {
      return error(
        400,
        'idempotency_key_required',
        'Writes need an Idempotency-Key of 8 to 200 characters',
      );
    }
    const fingerprint = `${method} ${url.pathname} ${text}`;
    const earlier = replies.get(key);
    if (earlier) {
      return earlier.fingerprint === fingerprint
        ? earlier.reply
        : error(
            409,
            'idempotency_key_reused',
            'This key was used for a different request',
          );
    }
    const reply = run();
    if (reply.status < 500) replies.set(key, { fingerprint, reply });
    return reply;
  }

  return async (input, init) => {
    const request =
      input instanceof Request
        ? input
        : new Request(new URL(String(input), 'http://mock.chappi'), init);
    const reply = await answer(request);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
