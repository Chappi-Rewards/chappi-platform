import createClient, { type Client, type Middleware } from 'openapi-fetch';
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
        : (request) => globalThis.fetch(request),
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
