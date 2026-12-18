import { RESTOCK_ROUTING_FEE_BPS } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type RestockOrder = S['RestockOrder'];
export type RestockStatus = S['RestockStatus'];

const DAY_MS = 24 * 60 * 60 * 1000;

// Delivery windows offered on each of the next days, in Lagos time (UTC+1, no daylight saving).
export const WINDOW_HOURS: readonly (readonly [number, number])[] = [
  [9, 13],
  [14, 17],
];

export interface Window {
  from: string;
  to: string;
}

// The next days' windows as ISO times, from tomorrow in Lagos.
export function deliveryWindows(now: Date, days: number): Window[] {
  const lagos = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const at = (day: string, hour: number) =>
    new Date(
      `${day}T${String(hour).padStart(2, '0')}:00:00+01:00`,
    ).toISOString();
  return Array.from({ length: days }, (_, i) =>
    lagos.format(new Date(now.getTime() + (i + 1) * DAY_MS)),
  ).flatMap((day) =>
    WINDOW_HOURS.map(([from, to]) => ({
      from: at(day, from),
      to: at(day, to),
    })),
  );
}

// Chappi's routing fee on delivered goods, and what the distributor receives.
export function feeOn(totalKobo: number): { feeKobo: number; netKobo: number } {
  const feeKobo = Math.floor((totalKobo * RESTOCK_ROUTING_FEE_BPS) / 10_000);
  return { feeKobo, netKobo: totalKobo - feeKobo };
}

// Restock orders from the shops on the distributor's routes.
export class OrderDesk {
  constructor(
    private readonly api: ChappiApi,
    private readonly supplierId: () => string,
    private readonly newId: () => string,
  ) {}

  async list(status: RestockStatus): Promise<RestockOrder[] | null> {
    const { data } = await this.api.GET(
      '/v1/suppliers/{supplierId}/restock-orders',
      {
        params: { path: { supplierId: this.supplierId() }, query: { status } },
      },
    );
    return data ? data.items : null;
  }

  async order(id: string): Promise<RestockOrder | null> {
    const { data } = await this.api.GET('/v1/restock-orders/{restockOrderId}', {
      params: { path: { restockOrderId: id } },
    });
    return data ?? null;
  }

  async accept(id: string, window: Window): Promise<RestockOrder | null> {
    const { data } = await this.api.POST(
      '/v1/restock-orders/{restockOrderId}/accept',
      {
        params: {
          path: { restockOrderId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: window,
      },
    );
    return data ?? null;
  }

  // The accepted order leaves for the shop; the shop is told it is on the way.
  async dispatch(id: string): Promise<RestockOrder | null> {
    const { data } = await this.api.POST(
      '/v1/restock-orders/{restockOrderId}/dispatch',
      {
        params: {
          path: { restockOrderId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
      },
    );
    return data ?? null;
  }

  // The shop sees the reason.
  async decline(
    id: string,
    reason: string,
  ): Promise<RestockOrder | 'too_short' | null> {
    if (reason.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/restock-orders/{restockOrderId}/decline',
      {
        params: {
          path: { restockOrderId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { reason: reason.trim() },
      },
    );
    return data ?? null;
  }
}
