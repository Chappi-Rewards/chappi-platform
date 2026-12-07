import type { components } from '../schema.js';
import type { Seed } from './fixtures.js';

export type S = components['schemas'];
export type Reply = { status: number; body: unknown };
export type User =
  | 'merchant'
  | 'shopper'
  | 'distributor'
  | 'brand'
  | 'ops_support'
  | 'ops_fraud'
  | 'ops_finance'
  | 'ops_admin'
  | 'field_agent'
  | 'field_supervisor'
  | 'city_manager';
export interface Context {
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  state: Seed;
  now: Date;
  user: User;
}
export type Handler = (ctx: Context) => Reply;

export const error = (
  status: number,
  code: string,
  message: string,
): Reply => ({
  status,
  body: { error: code, message },
});
export const ok = (body: unknown, status = 200): Reply => ({ status, body });

export function page<T>(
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
