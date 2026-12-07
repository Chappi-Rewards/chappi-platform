import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { nairaToKobo, toUnits } from './money.js';

type S = components['schemas'];
export type Offer = S['Offer'];
export type Product = S['Product'];
export type ProductProblem =
  | 'invalid_price'
  | 'invalid_stock'
  | 'missing_details'
  | 'barcode_taken'
  | 'error';

export interface NewProduct {
  brand: string;
  name: string;
  size: string;
  category: string;
  barcode: string;
}

// The shop's products: its offers, the catalogue to add from, and new products for review.
export class Products {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  async offers(search = ''): Promise<Offer[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/offers', {
      params: {
        path: { storeId: this.storeId },
        query: { q: search || undefined, includeHidden: true },
      },
    });
    return data ? data.items : null;
  }

  // Catalogue products matching the words or barcode, minus those the shop already sells.
  async catalogue(search: string): Promise<Product[] | null> {
    const words = search.trim();
    if (!words) return [];
    const barcode = /^[0-9]{8,14}$/.test(words);
    const [found, mine] = await Promise.all([
      this.api.GET('/v1/catalogue/products', {
        params: { query: barcode ? { barcode: words } : { q: words } },
      }),
      this.offers(),
    ]);
    if (!found.data || !mine) return null;
    const sold = new Set(mine.map((o) => o.product.id));
    return found.data.items.filter((p) => !sold.has(p.id));
  }

  // Saves the shop's price and stock, as typed, for a catalogue product.
  async save(
    productId: string,
    price: string,
    stock: string,
  ): Promise<ProductProblem | Offer> {
    const priceKobo = nairaToKobo(price);
    if (!priceKobo) return 'invalid_price';
    const units = toUnits(stock);
    if (units === null) return 'invalid_stock';
    const { data } = await this.api.PUT(
      '/v1/stores/{storeId}/offers/{productId}',
      {
        params: {
          path: { storeId: this.storeId, productId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { priceKobo, stock: units },
      },
    );
    return data ?? 'error';
  }

  // Sends a product the catalogue lacks for review and puts it on sale in the shop at once.
  async submit(
    input: NewProduct,
    price: string,
    stock: string,
  ): Promise<ProductProblem | Offer> {
    if (
      !input.brand.trim() ||
      input.name.trim().length < 2 ||
      !input.size.trim() ||
      input.category.trim().length < 2
    )
      return 'missing_details';
    const barcode = input.barcode.replace(/\s/g, '');
    if (barcode && !/^[0-9]{8,14}$/.test(barcode)) return 'missing_details';
    if (!nairaToKobo(price)) return 'invalid_price';
    if (toUnits(stock) === null) return 'invalid_stock';
    const { data, response } = await this.api.POST(
      '/v1/catalogue/submissions',
      {
        params: { header: { 'Idempotency-Key': this.newId() } },
        body: {
          clientSubmissionId: `sub-${this.newId()}`,
          brand: input.brand.trim(),
          name: input.name.trim(),
          size: input.size.trim(),
          category: input.category.trim(),
          gtin: barcode || null,
        },
      },
    );
    if (response.status === 409) return 'barcode_taken';
    if (!data) return 'error';
    return this.save(data.id, price, stock);
  }
}
