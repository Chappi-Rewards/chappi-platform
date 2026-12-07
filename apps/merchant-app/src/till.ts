import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';
import type { OfflineCache } from '../../../packages/mobile-core/src/offline.js';
import type { SalesSync } from './sync.js';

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
    // The shop's offers as last seen, so the till still works with no connection.
    private readonly cache?: OfflineCache<Offer[]>,
  ) {}

  async offers(search = ''): Promise<Offer[] | null> {
    try {
      const { data } = await this.api.GET('/v1/stores/{storeId}/offers', {
        params: {
          path: { storeId: this.storeId },
          query: { q: search || undefined, limit: 100 },
        },
      });
      if (data && !search) await this.cache?.save(data.items);
      if (data) return data.items;
    } catch {
      // No connection: fall back to the copy on the phone.
    }
    const saved = await this.cache?.load();
    if (!saved) return null;
    const words = search.trim().toLowerCase();
    return saved.value.filter((o) =>
      `${o.product.brand} ${o.product.name} ${o.product.size}`
        .toLowerCase()
        .includes(words),
    );
  }

  // Adds one more of the offer; never past the stock on the shelf.
  add(offer: Offer): void {
    const line = this.lines.find(
      (l) => l.offer.product.id === offer.product.id,
    );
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
    return this.lines.reduce(
      (sum, l) => sum + l.quantity * l.offer.priceKobo,
      0,
    );
  }

  // Records the sale. The same clientSaleId is sent on a retry, so it is recorded once.
  // 'offline' means Chappi could not be reached: the basket stays, ready to save on the phone.
  async record(): Promise<Sale | 'offline' | null> {
    if (this.lines.length === 0) return null;
    const clientSaleId = `till-${this.newId()}`;
    let reply;
    try {
      reply = await this.api.POST('/v1/stores/{storeId}/sales', {
        params: {
          path: { storeId: this.storeId },
          header: { 'Idempotency-Key': clientSaleId },
        },
        body: {
          clientSaleId,
          paymentMethod: this.paymentMethod,
          lines: this.lines.map((l) => ({
            productId: l.offer.product.id,
            quantity: l.quantity,
          })),
        },
      });
    } catch {
      return 'offline';
    }
    if (reply.response.status >= 500) return 'offline';
    this.sale = reply.data ?? null;
    return this.sale;
  }

  // Keeps the sale on the phone until it can be sent, with the customer's number if given.
  async saveOffline(
    sync: SalesSync,
    typedPhone: string,
    now = new Date(),
  ): Promise<'invalid_phone' | null> {
    const phone = typedPhone.trim() ? toInternational(typedPhone) : null;
    if (typedPhone.trim() && !phone) return 'invalid_phone';
    await sync.save({
      clientSaleId: `till-${this.newId()}`,
      recordedAt: now.toISOString(),
      paymentMethod: this.paymentMethod,
      lines: this.lines.map((l) => ({
        productId: l.offer.product.id,
        name: `${l.offer.product.name} ${l.offer.product.size}`,
        quantity: l.quantity,
        priceKobo: l.offer.priceKobo,
      })),
      totalKobo: this.totalKobo,
      customerPhone: phone,
    });
    this.clear();
    return null;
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

  async sendPhoneCode(
    typed: string,
  ): Promise<'invalid_phone' | 'error' | null> {
    const phone = toInternational(typed);
    if (!phone) return 'invalid_phone';
    if (!this.sale) return 'error';
    const { response } = await this.api.POST('/v1/sales/{saleId}/phone-code', {
      params: {
        path: { saleId: this.sale.id },
        header: { 'Idempotency-Key': this.newId() },
      },
      body: { phone },
    });
    return response.ok ? null : 'error';
  }

  async confirmPhoneCode(code: string): Promise<'wrong_code' | 'error' | null> {
    if (!this.sale) return 'error';
    const { data, response } = await this.api.POST(
      '/v1/sales/{saleId}/phone-code/confirm',
      {
        params: {
          path: { saleId: this.sale.id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { code: code.trim() },
      },
    );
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
