import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type Offer = S['Offer'];
export type Sale = S['Sale'];
export type PaymentMethod = S['PaymentMethod'];
export interface CartLine {
  offer: Offer;
  quantity: number;
}

// One sale at the till: the basket, how the customer paid, then the sale's QR or a phone code.
export class Till {
  lines: CartLine[] = [];
  paymentMethod: PaymentMethod = 'cash';
  sale: Sale | null = null;

  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async offers(search = ''): Promise<Offer[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/offers', {
      params: { path: { storeId: this.storeId }, query: { q: search || undefined, limit: 100 } },
    });
    return data ? data.items : null;
  }

  // Adds one more of the offer; never past the stock on the shelf.
  add(offer: Offer): void {
    const line = this.lines.find((l) => l.offer.product.id === offer.product.id);
    if (line) {
      if (line.quantity < offer.stock) line.quantity += 1;
    } else if (offer.stock > 0) this.lines.push({ offer, quantity: 1 });
  }

  remove(productId: string): void {
    const line = this.lines.find((l) => l.offer.product.id === productId);
    if (!line) return;
    line.quantity -= 1;
    if (line.quantity === 0) this.lines = this.lines.filter((l) => l !== line);
  }

  get items(): number {
    return this.lines.reduce((sum, l) => sum + l.quantity, 0);
  }

  get totalKobo(): number {
    return this.lines.reduce((sum, l) => sum + l.quantity * l.offer.priceKobo, 0);
  }

  // Records the sale. The same clientSaleId is sent on a retry, so it is recorded once.
  async record(): Promise<Sale | null> {
    if (this.lines.length === 0) return null;
    const clientSaleId = `till-${this.newId()}`;
    const { data } = await this.api.POST('/v1/stores/{storeId}/sales', {
      params: {
        path: { storeId: this.storeId },
        header: { 'Idempotency-Key': clientSaleId },
      },
      body: {
        clientSaleId,
        paymentMethod: this.paymentMethod,
        lines: this.lines.map((l) => ({ productId: l.offer.product.id, quantity: l.quantity })),
      },
    });
    this.sale = data ?? null;
    return this.sale;
  }

  // Reads the sale again, to see whether the customer has scanned its QR.
  async refresh(): Promise<Sale | null> {
    if (!this.sale) return null;
    const { data } = await this.api.GET('/v1/sales/{saleId}', {
      params: { path: { saleId: this.sale.id } },
    });
    if (data) this.sale = data;
    return this.sale;
  }

  async sendPhoneCode(typed: string): Promise<'invalid_phone' | 'error' | null> {
    const phone = toInternational(typed);
    if (!phone) return 'invalid_phone';
    if (!this.sale) return 'error';
    const { response } = await this.api.POST('/v1/sales/{saleId}/phone-code', {
      params: { path: { saleId: this.sale.id }, header: { 'Idempotency-Key': this.newId() } },
      body: { phone },
    });
    return response.ok ? null : 'error';
  }

  async confirmPhoneCode(code: string): Promise<'wrong_code' | 'error' | null> {
    if (!this.sale) return 'error';
    const { data, response } = await this.api.POST('/v1/sales/{saleId}/phone-code/confirm', {
      params: { path: { saleId: this.sale.id }, header: { 'Idempotency-Key': this.newId() } },
      body: { code: code.trim() },
    });
    if (response.status === 400 || response.status === 409) return 'wrong_code';
    if (!data) return 'error';
    this.sale = data;
    return null;
  }

  // Starts the next sale.
  clear(): void {
    this.lines = [];
    this.paymentMethod = 'cash';
    this.sale = null;
  }
}
