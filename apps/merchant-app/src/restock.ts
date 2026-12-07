import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type Supplier = S['Supplier'];
export type SupplierOffer = S['SupplierOffer'];
export type RestockOrder = S['RestockOrder'];
export type RestockPayment = S['NewRestockOrder']['payment'];

// Stock credit the store can spend now: approved, and what is left of the limit.
export interface StockCredit {
  availableKobo: number;
  limitKobo: number;
}

// Reordering from the distributors that serve the shop, and confirming what arrives.
export class Restock {
  private basket = new Map<
    string,
    { offer: SupplierOffer; quantity: number }
  >();
  supplier: Supplier | null = null;
  payment: RestockPayment = 'pay_on_delivery';

  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  async suppliers(): Promise<Supplier[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/suppliers', {
      params: { path: { storeId: this.storeId } },
    });
    return data ? data.items : null;
  }

  // Opens a distributor's catalogue with an empty basket.
  async open(supplier: Supplier): Promise<SupplierOffer[] | null> {
    this.supplier = supplier;
    this.basket.clear();
    this.payment = 'pay_on_delivery';
    const { data } = await this.api.GET('/v1/suppliers/{supplierId}/offers', {
      params: { path: { supplierId: supplier.id } },
    });
    return data ? data.items : null;
  }

  async stockCredit(): Promise<StockCredit | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/credit', {
      params: { path: { storeId: this.storeId } },
    });
    const line = data?.stockCredit;
    if (!line || line.status !== 'approved' || line.limitKobo === null)
      return null;
    return {
      availableKobo: Math.max(0, line.limitKobo - line.usedKobo),
      limitKobo: line.limitKobo,
    };
  }

  // The first tap orders the distributor's minimum; each further tap adds one.
  add(offer: SupplierOffer): void {
    const line = this.basket.get(offer.product.id);
    if (line) line.quantity += 1;
    else
      this.basket.set(offer.product.id, {
        offer,
        quantity: offer.minimumQuantity,
      });
  }

  // Below the minimum the line goes, since the distributor would refuse it.
  remove(productId: string): void {
    const line = this.basket.get(productId);
    if (!line) return;
    if (line.quantity - 1 < line.offer.minimumQuantity)
      this.basket.delete(productId);
    else line.quantity -= 1;
  }

  quantity(productId: string): number {
    return this.basket.get(productId)?.quantity ?? 0;
  }

  get lines() {
    return [...this.basket.values()];
  }

  get totalKobo(): number {
    return this.lines.reduce(
      (sum, l) => sum + l.offer.priceKobo * l.quantity,
      0,
    );
  }

  async place(): Promise<RestockOrder | 'no_credit' | null> {
    if (!this.supplier || this.lines.length === 0) return null;
    const id = this.newId();
    const { data, response } = await this.api.POST(
      '/v1/stores/{storeId}/restock-orders',
      {
        params: {
          path: { storeId: this.storeId },
          header: { 'Idempotency-Key': id },
        },
        body: {
          clientOrderId: `restock-${id}`,
          supplierId: this.supplier.id,
          payment: this.payment,
          lines: this.lines.map((l) => ({
            productId: l.offer.product.id,
            quantity: l.quantity,
          })),
        },
      },
    );
    if (response.status === 409) return 'no_credit';
    if (data) this.basket.clear();
    return data ?? null;
  }

  async orders(): Promise<RestockOrder[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/restock-orders', {
      params: { path: { storeId: this.storeId } },
    });
    return data ? data.items : null;
  }

  // What arrived, line by line; anything short is not paid for and the order shows as disputed.
  async confirmDelivery(
    orderId: string,
    received: Record<string, number>,
  ): Promise<RestockOrder | null> {
    const { data } = await this.api.POST(
      '/v1/restock-orders/{restockOrderId}/confirm-delivery',
      {
        params: {
          path: { restockOrderId: orderId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: {
          lines: Object.entries(received).map(
            ([productId, receivedQuantity]) => ({
              productId,
              receivedQuantity,
            }),
          ),
        },
      },
    );
    return data ?? null;
  }
}

// Every line received in full.
export function allArrived(order: RestockOrder): Record<string, number> {
  return Object.fromEntries(order.lines.map((l) => [l.productId, l.quantity]));
}
