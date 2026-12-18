import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type { SalesSync } from './sync.js';

type S = components['schemas'];
export type Campaign = S['StoreCampaign'];

// What needs the owner now, gathered from the shop's own records; newest work first.
export type Alert =
  | { kind: 'order'; order: S['Order'] }
  | { kind: 'delivery'; restock: S['RestockOrder'] }
  | { kind: 'offline'; pending: number }
  | { kind: 'campaign'; campaign: Campaign }
  | { kind: 'payout'; payout: S['Payout'] };

export class Alerts {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly sync: SalesSync,
    private readonly newId: () => string,
  ) {}

  private get path() {
    return { path: { storeId: this.storeId } };
  }

  async list(): Promise<Alert[] | null> {
    const [orders, restock, campaigns, payouts, pending] = await Promise.all([
      this.api.GET('/v1/stores/{storeId}/orders', {
        params: { ...this.path, query: { status: 'placed' } },
      }),
      this.api.GET('/v1/stores/{storeId}/restock-orders', {
        params: this.path,
      }),
      this.api.GET('/v1/stores/{storeId}/campaigns', { params: this.path }),
      this.api.GET('/v1/stores/{storeId}/payouts', { params: this.path }),
      this.sync.pending(),
    ]);
    if (!orders.data || !restock.data || !campaigns.data || !payouts.data)
      return null;
    const paid = payouts.data.items.find((p) => p.status === 'paid');
    return [
      ...orders.data.items.map((order): Alert => ({ kind: 'order', order })),
      ...restock.data.items
        .filter((r) => r.status === 'accepted' || r.status === 'dispatched')
        .map((r): Alert => ({ kind: 'delivery', restock: r })),
      ...(pending.length > 0
        ? [{ kind: 'offline', pending: pending.length } as Alert]
        : []),
      ...campaigns.data.items
        .filter(
          (c) => !c.joined && (c.status === 'scheduled' || c.status === 'live'),
        )
        .map((campaign): Alert => ({ kind: 'campaign', campaign })),
      ...(paid ? [{ kind: 'payout', payout: paid } as Alert] : []),
    ];
  }

  // One tap joins a brand campaign: the shop earns its bonus on every unit sold.
  async join(campaignId: string): Promise<Campaign | null> {
    const { data } = await this.api.POST(
      '/v1/stores/{storeId}/campaigns/{campaignId}/join',
      {
        params: {
          path: { storeId: this.storeId, campaignId },
          header: { 'Idempotency-Key': this.newId() },
        },
      },
    );
    return data ?? null;
  }
}
