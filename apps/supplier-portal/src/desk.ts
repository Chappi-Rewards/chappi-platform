import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type SupplierOffer = S['SupplierOffer'];
export type SupplierProfile = S['SupplierProfile'];
export type SupplierStore = S['SupplierStore'];
export type Settlement = S['Settlement'];
export type SupplierCampaign = S['SupplierCampaign'];
export type SupplierRep = S['SupplierRep'];
export type Product = S['Product'];

export type PriceProblem = 'invalid_price' | 'invalid_minimum' | 'error';

// Naira typed by a person ("12,000" or "12000.50") as whole kobo; null when it is not a price.
export function nairaToKobo(text: string): number | null {
  const clean = text.replace(/[,\s₦]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, part = ''] = clean.split('.');
  const kobo = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  return Number.isSafeInteger(kobo) && kobo > 0 ? kobo : null;
}

// The distributor's own figures: price list, shops, money, campaigns, reps and scorecard.
export class DistributorDesk {
  constructor(
    private readonly api: ChappiApi,
    private readonly supplierId: () => string,
    private readonly newId: () => string,
  ) {}

  private get path() {
    return { supplierId: this.supplierId() };
  }

  async offers(): Promise<SupplierOffer[] | null> {
    const { data } = await this.api.GET('/v1/suppliers/{supplierId}/offers', {
      params: { path: this.path },
    });
    return data ? data.items : null;
  }

  // Catalogue products by words, to add to the price list.
  async findProducts(words: string): Promise<Product[] | null> {
    if (words.trim().length < 2) return [];
    const { data } = await this.api.GET('/v1/catalogue/products', {
      params: { query: { q: words.trim() } },
    });
    return data ? data.items : null;
  }

  async setOffer(
    productId: string,
    price: string,
    minimum: string,
  ): Promise<SupplierOffer | PriceProblem> {
    const priceKobo = nairaToKobo(price);
    if (priceKobo === null) return 'invalid_price';
    const minimumQuantity = Number(minimum);
    if (!Number.isSafeInteger(minimumQuantity) || minimumQuantity < 1)
      return 'invalid_minimum';
    const { data } = await this.api.PUT(
      '/v1/suppliers/{supplierId}/offers/{productId}',
      {
        params: {
          path: { ...this.path, productId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { priceKobo, minimumQuantity },
      },
    );
    return data ?? 'error';
  }

  async profile(): Promise<SupplierProfile | null> {
    const { data } = await this.api.GET('/v1/suppliers/{supplierId}/profile', {
      params: { path: this.path },
    });
    return data ?? null;
  }

  async stores(): Promise<SupplierStore[] | null> {
    const { data } = await this.api.GET('/v1/suppliers/{supplierId}/stores', {
      params: { path: this.path },
    });
    return data ? data.items : null;
  }

  async settlements(): Promise<S['SettlementList'] | null> {
    const { data } = await this.api.GET(
      '/v1/suppliers/{supplierId}/settlements',
      { params: { path: this.path } },
    );
    return data ?? null;
  }

  async campaigns(): Promise<SupplierCampaign[] | null> {
    const { data } = await this.api.GET(
      '/v1/suppliers/{supplierId}/campaigns',
      { params: { path: this.path } },
    );
    return data ? data.items : null;
  }

  async reps(): Promise<SupplierRep[] | null> {
    const { data } = await this.api.GET('/v1/suppliers/{supplierId}/reps', {
      params: { path: this.path },
    });
    return data ? data.items : null;
  }
}
