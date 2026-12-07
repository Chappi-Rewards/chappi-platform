import { SALE_SYNC_RETRY_SECONDS } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type {
  KeyValueStore,
  QueuedItem,
} from '../../../packages/mobile-core/src/offline.js';
import { OfflineQueue } from '../../../packages/mobile-core/src/offline.js';

type S = components['schemas'];
export type Sale = S['Sale'];

// A sale kept on the phone while Chappi cannot be reached. Its ID is made here, so a sale
// sent twice is recorded once.
export interface OfflineSale {
  clientSaleId: string;
  recordedAt: string;
  paymentMethod: S['PaymentMethod'];
  lines: {
    productId: string;
    name: string;
    quantity: number;
    priceKobo: number;
  }[];
  totalKobo: number;
  // The customer's number, if given: the verification code goes to it once the sale is sent.
  customerPhone: string | null;
}

// A sent sale whose customer gets points once they read back the code sent to their phone.
export interface AwaitingCode {
  sale: Sale;
  phone: string;
}

export interface SyncState {
  online: boolean;
  syncing: boolean;
  pending: number;
}

export const SYNC_RETRY_MS = SALE_SYNC_RETRY_SECONDS * 1000;

// Sends sales saved offline, oldest first. Chappi refusing a sale (a 4xx) moves it to a
// separate list for support, never deletes it; no connection or a server error keeps it queued.
export class SalesSync {
  private readonly queue: OfflineQueue<OfflineSale>;
  private readonly refusedQueue: OfflineQueue<OfflineSale>;
  private listeners = new Set<() => void>();
  state: SyncState = { online: true, syncing: false, pending: 0 };
  awaitingCode: AwaitingCode[] = [];
  lastSent: Sale[] = [];

  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    store: KeyValueStore,
    newId: () => string,
  ) {
    this.queue = new OfflineQueue<OfflineSale>(
      store,
      `sales:${storeId}`,
      undefined,
      newId,
    );
    this.refusedQueue = new OfflineQueue<OfflineSale>(
      store,
      `sales-refused:${storeId}`,
      undefined,
      newId,
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: Partial<SyncState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  // A request that could not reach Chappi puts the badge offline; any answer puts it back online.
  noteReached(online: boolean): void {
    if (online !== this.state.online) this.set({ online });
  }

  async save(sale: OfflineSale): Promise<void> {
    await this.queue.enqueue(sale);
    this.set({ pending: (await this.queue.pending()).length, online: false });
  }

  async pending(): Promise<QueuedItem<OfflineSale>[]> {
    return this.queue.pending();
  }

  async refused(): Promise<OfflineSale[]> {
    return (await this.refusedQueue.pending()).map((i) => i.payload);
  }

  // True once a sale has waited past the offline limit: the till must stop saving offline.
  overLimit(): Promise<boolean> {
    return this.queue.overLimit();
  }

  async refresh(): Promise<void> {
    this.set({ pending: (await this.queue.pending()).length });
  }

  async sync(): Promise<{ sent: number; remaining: number }> {
    this.set({ syncing: true });
    this.lastSent = [];
    const result = await this.queue.flush((item) => this.send(item.payload));
    this.set({ syncing: false, pending: result.remaining });
    return result;
  }

  private async send(sale: OfflineSale): Promise<'sent' | 'retry'> {
    let reply;
    try {
      reply = await this.api.POST('/v1/stores/{storeId}/sales', {
        params: {
          path: { storeId: this.storeId },
          header: { 'Idempotency-Key': sale.clientSaleId },
        },
        body: {
          clientSaleId: sale.clientSaleId,
          recordedAt: sale.recordedAt,
          paymentMethod: sale.paymentMethod,
          lines: sale.lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
          })),
        },
      });
    } catch {
      this.noteReached(false);
      return 'retry';
    }
    this.noteReached(true);
    const { data, response } = reply;
    if (response.status >= 500) return 'retry';
    if (!data) {
      await this.refusedQueue.enqueue(sale);
      return 'sent';
    }
    this.lastSent.push(data);
    if (sale.customerPhone) {
      try {
        const { response: coded } = await this.api.POST(
          '/v1/sales/{saleId}/phone-code',
          {
            params: {
              path: { saleId: data.id },
              header: { 'Idempotency-Key': `${sale.clientSaleId}-code` },
            },
            body: { phone: sale.customerPhone },
          },
        );
        if (coded.ok)
          this.awaitingCode.push({ sale: data, phone: sale.customerPhone });
      } catch {
        this.noteReached(false);
      }
    }
    return 'sent';
  }

  codeConfirmed(saleId: string): void {
    this.awaitingCode = this.awaitingCode.filter((a) => a.sale.id !== saleId);
  }
}
