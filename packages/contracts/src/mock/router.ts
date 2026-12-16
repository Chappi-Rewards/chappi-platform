import { OFFER_CONFIRMATION_EXPIRY_DAYS } from '../../../config/params.js';
import contract from '../../openapi.json' with { type: 'json' };
import { SAMPLE_PHONE_CODE, seed, type Seed } from './fixtures.js';
import {
  error,
  ok,
  page,
  type Handler,
  type Reply,
  type S,
  type User,
} from './reply.js';
import { billsHandlers } from './bills.js';
import { campaignHandlers } from './campaigns.js';
import { creditHandlers } from './credit.js';
import { distributorHandlers } from './distributor.js';
import { isOps, opsHandlers } from './ops.js';
import { peopleHandlers } from './people.js';
import { ledgerHandlers } from './ledger.js';
import { ordersHandlers } from './orders.js';
import { restockHandlers } from './restock.js';
import { rewardsHandlers } from './rewards.js';
import { staffHandlers } from './staff.js';
import { accountHandlers } from './account.js';
import { claimHandlers } from './claims.js';
import { salesHandlers } from './sales.js';
import { shopperHandlers } from './shopper.js';
import { supportHandlers } from './support.js';
import { fieldHandlers } from './field.js';
import { fieldAppHandlers } from './fieldapp.js';
import { fieldWorkHandlers } from './fieldwork.js';

const DAY_MS = 86_400_000;
const WRITE_METHODS = new Set(['post', 'put', 'patch', 'delete']);
// Routes that work before signing in.
const PUBLIC = new Set([
  'sendSignInCode',
  'signIn',
  'refreshSession',
  'listDeviceStaff',
  'staffSignIn',
]);

function matches(product: S['Product'], words: string | null): boolean {
  if (!words) return true;
  const text = `${product.brand} ${product.name}`.toLowerCase();
  return words
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
}

const TOKENS: Record<string, User> = {
  'mock-merchant': 'merchant',
  'mock-shopper': 'shopper',
  'mock-distributor': 'distributor',
  'mock-brand': 'brand',
  'mock-ops-support': 'ops_support',
  'mock-ops-fraud': 'ops_fraud',
  'mock-ops-finance': 'ops_finance',
  'mock-ops-admin': 'ops_admin',
  'mock-field-agent': 'field_agent',
  'mock-field-supervisor': 'field_supervisor',
  'mock-city-manager': 'city_manager',
};

function recordOf(state: Seed, user: User): S['Me'] {
  if (user === 'shopper') return state.shopper;
  if (user === 'distributor') return state.distributor;
  if (user === 'brand') return state.brandUser;
  if (isOps(user)) return state.opsUsers[user];
  if (user === 'field_agent') return state.field.app.user;
  if (user === 'field_supervisor') return state.field.app.work.supervisor;
  if (user === 'city_manager') {
    const { id, phone, name, roles, language, storeIds } =
      state.field.app.work.cityManager;
    return { id, phone, name, roles, language, storeIds };
  }
  return state.me;
}

function userByPhone(state: Seed, phone: string): User | null {
  return (
    (Object.values(TOKENS) as User[]).find(
      (u) => recordOf(state, u).phone === phone,
    ) ?? null
  );
}

// The shopper record also holds mock-only fields (points, PIN); only contract fields go out.
// The public profile; a distributor's carries the supplier they work for.
export function publicMe(user: S['Me']): S['Me'] {
  const { id, phone, name, roles, language, storeIds, supplierId, homeAreaId } =
    user;
  return {
    id,
    phone,
    name,
    roles,
    language,
    storeIds,
    ...(supplierId ? { supplierId } : {}),
    ...(homeAreaId ? { homeAreaId } : {}),
  };
}

// One handler per operationId in openapi.json. A test fails if any operation lacks one.
export const handlers: Record<string, Handler> = {
  ...salesHandlers,
  ...shopperHandlers,
  ...ordersHandlers,
  ...restockHandlers,
  ...ledgerHandlers,
  ...billsHandlers,
  ...creditHandlers,
  ...campaignHandlers,
  ...rewardsHandlers,
  ...distributorHandlers,
  ...opsHandlers,
  ...peopleHandlers,
  ...supportHandlers,
  ...fieldHandlers,
  ...fieldAppHandlers,
  ...fieldWorkHandlers,
  ...staffHandlers,
  ...accountHandlers,
  ...claimHandlers,
  getMe: ({ state, user }) => ok(publicMe(recordOf(state, user))),

  // Sign-in for every app. The mock sends no SMS: the code is always SAMPLE_PHONE_CODE, and the
  // token it returns is the sample user's mock token, so later calls act as that user.
  sendSignInCode: ({ state, body }) => {
    const phone = (body as { phone?: unknown } | null)?.phone;
    if (typeof phone !== 'string' || !/^\+234[0-9]{10}$/.test(phone))
      return error(
        400,
        'invalid_phone',
        'Give the phone as +234 and 10 digits',
      );
    if (!userByPhone(state, phone))
      return error(404, 'not_registered', 'No Chappi account uses this phone');
    return ok({ sentTo: `${phone.slice(0, 7)}****${phone.slice(-3)}` }, 202);
  },

  signIn: ({ state, body }) => {
    const { phone, code } = (body ?? {}) as { phone?: string; code?: string };
    const user = typeof phone === 'string' ? userByPhone(state, phone) : null;
    if (!user)
      return error(404, 'not_registered', 'No Chappi account uses this phone');
    if (code !== SAMPLE_PHONE_CODE)
      return error(400, 'wrong_code', 'That code is not right');
    const token = Object.keys(TOKENS).find((t) => TOKENS[t] === user)!;
    return ok(
      {
        token,
        expiresIn: 900,
        refreshToken: `refresh:${token}`,
        me: publicMe(recordOf(state, user)),
      },
      201,
    );
  },

  // The mock's refresh token is "refresh:" and the sample token; it never runs out.
  refreshSession: ({ state, body }) => {
    const refresh = (body as { refreshToken?: unknown } | null)?.refreshToken;
    const token =
      typeof refresh === 'string' ? refresh.replace(/^refresh:/, '') : '';
    const user = TOKENS[token];
    if (!refresh || !user) return error(401, 'signed_out', 'Sign in again');
    return ok(
      {
        token,
        expiresIn: 900,
        refreshToken: `refresh:${token}`,
        me: publicMe(recordOf(state, user)),
      },
      201,
    );
  },

  signOut: () => ok({ signedOut: true }),

  setMyLanguage: ({ state, body, user }) => {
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
    const me = recordOf(state, user);
    me.language = language;
    return ok(publicMe(me));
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
  user?: User;
  // Seed Alhaji Musa Stores as an approved Chappi Partner Store, to show growth credit.
  partnerStore?: boolean;
}

// A fetch function that answers from the contract and sample data, with no server.
// The bearer token picks the user: mock-merchant (Alhaji Musa Stores), mock-shopper (Aisha),
// mock-distributor (Northern Star), mock-brand (Sunrise Beverages), and mock-ops-support,
// mock-ops-fraud, mock-ops-finance or mock-ops-admin for the Ops console. The apps can share one
// mock and see each other's actions. Each call to createMockFetch starts from fresh data. Writes
// need an Idempotency-Key, as at the gateway: a repeated key returns the first reply, and a
// reused key with a different request is refused.
export function createMockFetch(options: MockOptions = {}): typeof fetch {
  const now = options.now ?? (() => new Date());
  const state = seed(now(), options.partnerStore);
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
    if (options.signedIn === false && !PUBLIC.has(route.operationId))
      return error(401, 'unauthorised', 'Sign in first');
    const values = url.pathname
      .match(route.pattern)!
      .slice(1)
      .map(decodeURIComponent);
    const params = Object.fromEntries(
      route.names.map((name, i) => [name, values[i]]),
    );
    const text = WRITE_METHODS.has(method) ? await request.text() : '';
    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
    const user: User = TOKENS[token ?? ''] ?? options.user ?? 'merchant';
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
        user,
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
