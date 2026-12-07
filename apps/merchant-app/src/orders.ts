import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type Order = S['Order'];
export type OrderStatus = S['OrderStatus'];
export type DeclineReason = Extract<
  S['CancelReason'],
  'out_of_stock' | 'shop_closed' | 'other'
>;

// The shop's online orders, from new to handed over.
export class Orders {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  async list(status: OrderStatus): Promise<Order[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/orders', {
      params: { path: { storeId: this.storeId }, query: { status } },
    });
    return data ? data.items : null;
  }

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  async accept(orderId: string): Promise<Order | null> {
    const { data } = await this.api.POST('/v1/orders/{orderId}/accept', {
      params: { path: { orderId }, header: this.key() },
    });
    return data ?? null;
  }

  // Packed: anything the shop does not have is left out and refunded to the shopper.
  async ready(
    orderId: string,
    unavailableProductIds: string[] = [],
  ): Promise<Order | null> {
    const { data } = await this.api.POST('/v1/orders/{orderId}/ready', {
      params: { path: { orderId }, header: this.key() },
      body: { unavailableProductIds },
    });
    return data ?? null;
  }

  async decline(orderId: string, reason: DeclineReason): Promise<Order | null> {
    const { data } = await this.api.POST('/v1/orders/{orderId}/cancel', {
      params: { path: { orderId }, header: this.key() },
      body: { reason },
    });
    return data ?? null;
  }

  // The shopper's pickup code turns the order into a verified sale with points.
  async handOver(
    orderId: string,
    code: string,
  ): Promise<Order | 'wrong_code' | null> {
    const { data, response } = await this.api.POST(
      '/v1/orders/{orderId}/handover',
      {
        params: { path: { orderId }, header: this.key() },
        body: { code: code.trim() },
      },
    );
    if (response.status === 400 || response.status === 409) return 'wrong_code';
    return data ?? null;
  }
}

// Minutes and seconds until the order cancels if not accepted, as m:ss.
export function timeLeft(acceptBy: string, now: number): string {
  const seconds = Math.max(0, Math.floor((Date.parse(acceptBy) - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
