import createClient, { type Client, type Middleware } from 'openapi-fetch';
import { APP_REQUEST_TIMEOUT_SECONDS } from '../../config/params.js';
import { createMockFetch, type MockOptions } from './mock/router.js';
import type { paths } from './schema.js';

export type ApiMode = 'mock' | 'live';
export type ChappiApi = Client<paths>;

// The one switch: an app reads its mode from configuration, such as an environment
// variable, and nothing else changes when it moves from mocks to the real API.
export function apiMode(value: string | undefined): ApiMode {
  if (value === undefined || value === '' || value === 'mock') return 'mock';
  if (value === 'live') return 'live';
  throw new RangeError(`API mode must be mock or live, got ${value}`);
}

export interface ApiOptions {
  mode: ApiMode;
  baseUrl?: string;
  token?: () => string | null;
  mock?: MockOptions;
  newKey?: () => string;
}

// A lost connection or a call past the time limit comes back as a 503 answer, so every screen
// shows its usual problem message instead of waiting forever.
export const UNREACHABLE = 'unreachable';
export async function reachOrGiveUp(
  request: Request,
  fetchFn: (request: Request, init?: RequestInit) => Promise<Response> = (
    r,
    init,
  ) => globalThis.fetch(r, init),
  limitMs: number = APP_REQUEST_TIMEOUT_SECONDS * 1000,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(UNREACHABLE));
    }, limitMs);
  });
  try {
    return await Promise.race([
      fetchFn(request, { signal: controller.signal }),
      late,
    ]);
  } catch {
    return new Response(
      JSON.stringify({
        error: UNREACHABLE,
        message: 'Cannot reach Chappi. Check your connection and try again.',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    );
  } finally {
    clearTimeout(timer);
  }
}

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApi(options: ApiOptions): ChappiApi {
  if (options.mode === 'live' && !options.baseUrl)
    throw new RangeError('The live API needs a baseUrl');
  const newKey = options.newKey ?? (() => crypto.randomUUID());
  const client = createClient<paths>({
    baseUrl: options.mode === 'live' ? options.baseUrl : 'http://mock.chappi',
    fetch:
      options.mode === 'mock'
        ? createMockFetch(options.mock)
        : (request) => reachOrGiveUp(request),
  });
  const headers: Middleware = {
    onRequest({ request }) {
      // Every write carries an Idempotency-Key. Callers that retry pass their own key so a
      // repeated attempt is recognised; otherwise each call gets a new one.
      if (
        WRITES.has(request.method) &&
        !request.headers.has('Idempotency-Key')
      ) {
        request.headers.set('Idempotency-Key', newKey());
      }
      const token = options.token?.();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
  };
  client.use(headers);
  return client;
}
