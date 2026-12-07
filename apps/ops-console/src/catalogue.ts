import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type Submission = S['CatalogueSubmission'];
export type Product = S['Product'];

// Products shops added that the catalogue lacked: put live, merge into a match, or reject.
export class CatalogueReview {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  async waiting(): Promise<Submission[] | null> {
    const { data } = await this.api.GET('/v1/ops/catalogue/submissions');
    return data ? data.items : null;
  }

  // Live catalogue products that might be the same thing: the same barcode, or the same brand.
  async matches(submission: Submission): Promise<Product[] | null> {
    const p = submission.product;
    const { data } = await this.api.GET('/v1/catalogue/products', {
      params: { query: p.gtin ? { barcode: p.gtin } : { q: p.brand } },
    });
    return data
      ? data.items.filter((x) => x.id !== p.id && x.status === 'live')
      : null;
  }

  async approve(
    productId: string,
    mergeIntoProductId?: string,
  ): Promise<Product | null> {
    const { data } = await this.api.POST(
      '/v1/ops/catalogue/submissions/{productId}/approve',
      {
        params: { path: { productId }, header: this.key() },
        body: mergeIntoProductId ? { mergeIntoProductId } : {},
      },
    );
    return data ?? null;
  }

  // The store sees the reason.
  async reject(
    productId: string,
    reason: string,
  ): Promise<Submission | 'too_short' | null> {
    if (reason.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/ops/catalogue/submissions/{productId}/reject',
      {
        params: { path: { productId }, header: this.key() },
        body: { note: reason.trim() },
      },
    );
    return data ?? null;
  }
}
