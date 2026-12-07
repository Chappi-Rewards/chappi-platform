import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type OpsMerchant = S['OpsMerchant'];
export type MerchantProfile = S['OpsMerchantProfile'];
export type MerchantStatus = S['MerchantStatus'];
export type OpsShopper = S['OpsShopper'];
export type PointsHistory = S['PointsHistory'];
export type DataRequest = S['DataRequest'];

// Merchants and shoppers as ops see them: lists, profiles, notes, status and points history.
export class People {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  async merchants(
    search: string,
    cursor?: string,
  ): Promise<{ items: OpsMerchant[]; nextCursor: string | null } | null> {
    const { data } = await this.api.GET('/v1/ops/merchants', {
      params: { query: { q: search.trim() || undefined, cursor } },
    });
    return data ?? null;
  }

  async merchant(storeId: string): Promise<MerchantProfile | null> {
    const { data } = await this.api.GET('/v1/ops/merchants/{storeId}', {
      params: { path: { storeId } },
    });
    return data ?? null;
  }

  async addNote(
    storeId: string,
    note: string,
  ): Promise<MerchantProfile | 'too_short' | null> {
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST('/v1/ops/merchants/{storeId}/notes', {
      params: { path: { storeId }, header: this.key() },
      body: { note: note.trim() },
    });
    return data ?? null;
  }

  // Suspending or reinstating a shop needs a reason, which goes into the audit log.
  async setStatus(
    storeId: string,
    status: MerchantStatus,
    note: string,
  ): Promise<MerchantProfile | 'too_short' | null> {
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST('/v1/ops/merchants/{storeId}/status', {
      params: { path: { storeId }, header: this.key() },
      body: { status, note: note.trim() },
    });
    return data ?? null;
  }

  // Shoppers are found by their full phone number only.
  async findShoppers(
    typed: string,
  ): Promise<OpsShopper[] | 'invalid_phone' | null> {
    const phone = toInternational(typed);
    if (!phone) return 'invalid_phone';
    const { data } = await this.api.GET('/v1/ops/shoppers', {
      params: { query: { phone } },
    });
    return data ? data.items : null;
  }

  async points(shopperId: string): Promise<PointsHistory | null> {
    const { data } = await this.api.GET('/v1/ops/shoppers/{shopperId}/points', {
      params: { path: { shopperId } },
    });
    return data ?? null;
  }

  async dataRequests(): Promise<DataRequest[] | null> {
    const { data } = await this.api.GET('/v1/ops/data-requests');
    return data ? data.items : null;
  }

  async completeDataRequest(
    id: string,
    note: string,
  ): Promise<DataRequest | 'too_short' | null> {
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/ops/data-requests/{requestId}/complete',
      {
        params: { path: { requestId: id }, header: this.key() },
        body: { note: note.trim() },
      },
    );
    return data ?? null;
  }
}

// Fees as a share of sales, in basis points, rounded down.
export function feeShareBps(feesKobo: number, salesKobo: number): number {
  return salesKobo > 0 ? Math.floor((feesKobo * 10_000) / salesKobo) : 0;
}
