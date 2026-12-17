import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  ONLINE_ORDER_COMMISSION_BPS,
  ORDER_ACCEPTANCE_MINUTES,
  POINT_VALUE_KOBO,
} from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;
const MINUTE_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_LINES = 200;
const MAX_QUANTITY = 999;

export type OrderStatus = 'placed' | 'accepted' | 'ready' | 'handed_over' | 'cancelled';
export type CancelReason = 'not_accepted_in_time' | 'out_of_stock' | 'shop_closed' | 'shopper_request' | 'other';
const STORE_REASONS: CancelReason[] = ['out_of_stock', 'shop_closed', 'other'];

export interface OrderLine {
  productId: string;
  name: string;
  quantity: number;
  unitPriceKobo: number;
  lineTotalKobo: number;
}

// The API's Order (packages/contracts, Order).
export interface Order {
  id: string;
  clientOrderId: string;
  storeId: string;
  storeName: string;
  shopperId: string;
  lines: OrderLine[];
  totalKobo: number;
  commissionKobo: number;
  fulfilment: 'pickup';
  status: OrderStatus;
  paymentStatus: 'held' | 'released' | 'refunded';
  acceptBy: string;
  handoverCode: string | null;
  cancelReason: CancelReason | null;
  saleId: string | null;
  pointsEarned: number;
  placedAt: string;
}

export interface PickupDependencies {
  pool: Pool;
  // Secret for the handover codes; the database keeps only their hash.
  codeKey: Buffer;
  // What the store can sell for an order (Offers and stock).
  offers: {
    orderable(
      db: Db,
      storeId: string,
      productIds: string[],
    ): Promise<Map<string, { offerId: string; productId: string; name: string; priceKobo: number; stock: number }>>;
    nameOf(storeId: string, db?: Db): Promise<string | null>;
    pointsRateOf(db: Db, storeId: string): Promise<number>;
    recordMissedConfirmation(client: PoolClient, storeId: string): Promise<unknown>;
  };
  // The caller's role at a store (Identity).
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  // The verified sale made at handover (Verification).
  sales: {
    recordOrderSale(
      client: PoolClient,
      order: {
        orderId: string;
        storeId: string;
        shopperId: string;
        staffUserId: string;
        lines: { offerId: string; productId: string; name: string; quantity: number; unitPriceKobo: number }[];
      },
    ): Promise<{ id: string }>;
  };
  now?: () => Date;
}

interface OrderRow {
  id: string;
  client_order_id: string | null;
  customer_user_id: string;
  store_id: string;
  status: OrderStatus;
  payment_status: Order['paymentStatus'];
  subtotal_kobo: string;
  accept_by: Date;
  placed_at: Date;
  cancel_reason: string | null;
  sale_id: string | null;
}

interface LineRow {
  offer_id: string;
  product_id: string;
  name: string;
  quantity: number;
  unit_price_kobo: string;
}

const COLUMNS = `id, client_order_id, customer_user_id, store_id, status, payment_status, subtotal_kobo, accept_by,
  placed_at, cancel_reason, sale_id`;

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

// The contract's reasons; the earlier names in the database read as their contract name.
const REASON_VIEW: Record<string, CancelReason> = {
  not_accepted_in_time: 'not_accepted_in_time',
  out_of_stock: 'out_of_stock',
  shop_closed: 'shop_closed',
  shopper_request: 'shopper_request',
  shopper_cancelled: 'shopper_request',
  merchant_declined: 'other',
  delivery_failed: 'other',
  other: 'other',
};

export const commissionOn = (totalKobo: number) =>
  Math.floor((totalKobo * ONLINE_ORDER_COMMISSION_BPS) / 10_000);

// Pickup orders (model: Orders, flow 2). The shopper orders from one store's in-stock offers;
// the store accepts within ORDER_ACCEPTANCE_MINUTES or the order is cancelled and refunded; the
// shopper's code at the counter hands it over and Verification records a verified sale.
// Stock comes off when that sale is verified, as for any sale.
export class PickupOrders {
  private readonly now: () => Date;

  constructor(private readonly deps: PickupDependencies) {
    this.now = deps.now ?? (() => new Date());
  }

  // Six digits from the order's ID and the key, so the code is never stored in the clear.
  code(orderId: string): string {
    const mac = createHmac('sha256', this.deps.codeKey).update(`order-handover:${orderId}`).digest();
    return String((mac.readUInt32BE(0) % 900_000) + 100_000);
  }

  private codeHash(code: string): Buffer {
    return createHmac('sha256', this.deps.codeKey).update(`order-code:${code}`).digest();
  }

  async place(client: PoolClient, caller: Caller, body: Record<string, unknown>): Promise<{ order: Order; created: boolean }> {
    const { clientOrderId, storeId, lines, fulfilment } = body;
    if (
      typeof clientOrderId !== 'string' ||
      clientOrderId.length < 8 ||
      clientOrderId.length > 64 ||
      typeof storeId !== 'string' ||
      !UUID.test(storeId) ||
      !Array.isArray(lines) ||
      lines.length === 0 ||
      lines.length > MAX_LINES ||
      lines.some(
        (l: Record<string, unknown> | null) =>
          typeof l?.productId !== 'string' ||
          !Number.isSafeInteger(l.quantity) ||
          (l.quantity as number) < 1 ||
          (l.quantity as number) > MAX_QUANTITY,
      )
    ) {
      throw failure(400, 'invalid_order', 'An order needs a clientOrderId, a store and 1 to 200 lines');
    }
    if (fulfilment !== 'pickup') throw failure(400, 'invalid_fulfilment', 'Only pickup is available');
    const wanted = lines as { productId: string; quantity: number }[];
    if (new Set(wanted.map((l) => l.productId)).size !== wanted.length) {
      throw failure(400, 'invalid_order', 'Each product appears once in an order');
    }
    const earlier = await client.query<OrderRow>(
      `SELECT ${COLUMNS} FROM orders.orders WHERE customer_user_id = $1 AND client_order_id = $2`,
      [caller.id, clientOrderId],
    );
    if (earlier.rows[0]) return { order: await this.view(client, earlier.rows[0], 'shopper'), created: false };
    const storeName = await this.deps.offers.nameOf(storeId, client);
    if (!storeName) throw failure(404, 'not_found', 'No such store');
    const offers = await this.deps.offers.orderable(client, storeId, wanted.map((l) => l.productId));
    for (const line of wanted) {
      const offer = offers.get(line.productId);
      if (!offer) throw failure(400, 'unknown_product', `The store has no offer for ${line.productId}`);
      if (offer.stock < line.quantity) throw failure(409, 'out_of_stock', `Only ${offer.stock} left of ${offer.name}`);
    }
    const subtotal = wanted.reduce((sum, l) => sum + l.quantity * offers.get(l.productId)!.priceKobo, 0);
    const placedAt = this.now();
    const acceptBy = new Date(placedAt.getTime() + ORDER_ACCEPTANCE_MINUTES * MINUTE_MS);
    const made = await client.query<OrderRow>(
      `INSERT INTO orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash,
              placed_at, accept_by, client_order_id)
       VALUES ($1, $2, 'basket', 'pickup', $3, '\\x00', $4, $5, $6)
       ON CONFLICT (customer_user_id, client_order_id) WHERE client_order_id IS NOT NULL DO NOTHING
       RETURNING ${COLUMNS}`,
      [caller.id, storeId, subtotal, placedAt, acceptBy, clientOrderId],
    );
    const row = made.rows[0];
    if (!row) {
      const raced = await client.query<OrderRow>(
        `SELECT ${COLUMNS} FROM orders.orders WHERE customer_user_id = $1 AND client_order_id = $2`,
        [caller.id, clientOrderId],
      );
      return { order: await this.view(client, raced.rows[0], 'shopper'), created: false };
    }
    await client.query('UPDATE orders.orders SET handover_code_hash = $2 WHERE id = $1', [
      row.id,
      this.codeHash(this.code(row.id)),
    ]);
    for (const [index, line] of wanted.entries()) {
      const offer = offers.get(line.productId)!;
      await client.query(
        `INSERT INTO orders.order_lines (order_id, line_no, offer_id, product_id, name, quantity, unit_price_kobo)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, index + 1, offer.offerId, offer.productId, offer.name, line.quantity, offer.priceKobo],
      );
    }
    await this.publish(client, row, 'order.placed', { totalKobo: subtotal, acceptBy: acceptBy.toISOString() });
    return { order: await this.view(client, row, 'shopper'), created: true };
  }

  async mine(db: Db, caller: Caller, limit = 50): Promise<{ items: Order[]; nextCursor: null }> {
    const found = await db.query<OrderRow>(
      `SELECT ${COLUMNS} FROM orders.orders WHERE customer_user_id = $1 ORDER BY placed_at DESC LIMIT $2`,
      [caller.id, Math.min(100, Math.max(1, limit))],
    );
    const items: Order[] = [];
    for (const row of found.rows) items.push(await this.view(db, row, 'shopper'));
    return { items, nextCursor: null };
  }

  async forStore(db: Db, caller: Caller, storeId: string, status?: string): Promise<{ items: Order[]; nextCursor: null }> {
    if (!UUID.test(storeId) || !(await this.deps.offers.nameOf(storeId, db))) throw failure(404, 'not_found', 'No such store');
    if (!(await this.deps.roleAt(db, caller, storeId))) throw failure(403, 'forbidden', 'Not your store');
    const found = await db.query<OrderRow>(
      `SELECT ${COLUMNS} FROM orders.orders WHERE store_id = $1 AND ($2::text IS NULL OR status = $2)
       ORDER BY placed_at DESC LIMIT 100`,
      [storeId, status ?? null],
    );
    const items: Order[] = [];
    for (const row of found.rows) items.push(await this.view(db, row, 'store'));
    return { items, nextCursor: null };
  }

  async get(db: Db, caller: Caller, orderId: string): Promise<Order> {
    const { row, viewer } = await this.find(db, caller, orderId);
    return this.view(db, row, viewer);
  }

  async accept(client: PoolClient, caller: Caller, orderId: string): Promise<Order> {
    const row = await this.forStaff(client, caller, orderId, ['placed']);
    // Past the window the order is the expiry worker's to cancel and refund.
    if (this.now().getTime() > row.accept_by.getTime()) {
      throw failure(409, 'order_expired', 'The order was not accepted in time and is being cancelled');
    }
    const updated = await client.query<OrderRow>(
      `UPDATE orders.orders SET status = 'accepted', accepted_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [row.id, this.now()],
    );
    await this.publish(client, updated.rows[0], 'order.accepted', {});
    return this.view(client, updated.rows[0], 'store');
  }

  // Packed: products the store does not have come off the order, and the total with them.
  async ready(client: PoolClient, caller: Caller, orderId: string, body: Record<string, unknown>): Promise<Order> {
    const row = await this.forStaff(client, caller, orderId, ['accepted']);
    const missing = body.unavailableProductIds;
    if (!Array.isArray(missing) || missing.some((id) => typeof id !== 'string')) {
      throw failure(400, 'invalid_ready', 'List the unavailable products, or none');
    }
    const lines = await this.lines(client, row.id);
    if (missing.some((id) => !lines.some((l) => l.product_id === id))) {
      throw failure(400, 'unknown_line', 'Only products in the order can be unavailable');
    }
    if (missing.length >= lines.length) throw failure(409, 'nothing_left', 'Cancel the order instead');
    if (missing.length) {
      await client.query('DELETE FROM orders.order_lines WHERE order_id = $1 AND product_id = ANY($2::uuid[])', [row.id, missing]);
    }
    const kept = lines.filter((l) => !missing.includes(l.product_id));
    const subtotal = kept.reduce((sum, l) => sum + l.quantity * Number(l.unit_price_kobo), 0);
    const updated = await client.query<OrderRow>(
      `UPDATE orders.orders SET status = 'ready', ready_at = $2, subtotal_kobo = $3 WHERE id = $1 RETURNING ${COLUMNS}`,
      [row.id, this.now(), subtotal],
    );
    await this.publish(client, updated.rows[0], 'order.ready', {
      totalKobo: subtotal,
      removedProductIds: missing,
    });
    return this.view(client, updated.rows[0], 'store');
  }

  async handOver(client: PoolClient, caller: Caller, orderId: string, body: Record<string, unknown>): Promise<Order> {
    const row = await this.forStaff(client, caller, orderId, ['ready']);
    const code = typeof body.code === 'string' ? body.code : '';
    const expected = this.codeHash(this.code(row.id));
    const given = this.codeHash(code);
    if (!timingSafeEqual(expected, given)) throw failure(400, 'wrong_code', 'The code does not match this order');
    const lines = await this.lines(client, row.id);
    const sale = await this.deps.sales.recordOrderSale(client, {
      orderId: row.id,
      storeId: row.store_id,
      shopperId: row.customer_user_id,
      staffUserId: caller.id,
      lines: lines.map((l) => ({
        offerId: l.offer_id,
        productId: l.product_id,
        name: l.name,
        quantity: l.quantity,
        unitPriceKobo: Number(l.unit_price_kobo),
      })),
    });
    const updated = await client.query<OrderRow>(
      `UPDATE orders.orders SET status = 'handed_over', handed_over_at = $2, sale_id = $3, payment_status = 'released'
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [row.id, this.now(), sale.id],
    );
    const total = Number(updated.rows[0].subtotal_kobo);
    await this.publish(client, updated.rows[0], 'order.handed_over', {
      saleId: sale.id,
      totalKobo: total,
      commissionKobo: commissionOn(total),
    });
    return this.view(client, updated.rows[0], 'store');
  }

  // The shopper cancels before the store accepts; the store before handover.
  async cancel(client: PoolClient, caller: Caller, orderId: string, body: Record<string, unknown>): Promise<Order> {
    const { row, viewer } = await this.find(client, caller, orderId, true);
    const reason = body.reason as CancelReason;
    const allowed: CancelReason[] = viewer === 'shopper' ? ['shopper_request', 'other'] : STORE_REASONS;
    if (!allowed.includes(reason)) throw failure(400, 'invalid_reason', 'Give a cancel reason');
    const open: OrderStatus[] = viewer === 'shopper' ? ['placed'] : ['placed', 'accepted', 'ready'];
    if (!open.includes(row.status)) throw failure(409, `order_${row.status}`, `The order is ${row.status}`);
    return this.view(client, await this.cancelRow(client, row, reason), viewer);
  }

  // Orders the store did not accept in time are cancelled and refunded, and the store's missed
  // confirmation is counted. Run by a scheduled worker; returns the orders it ended.
  // Of the store's pickup orders decided in the last 90 days, the share it accepted, in basis points.
  async acceptanceBps(db: Db, storeId: string, at: Date): Promise<number | null> {
    const found = await db.query<{ accepted: string; total: string }>(
      `SELECT count(*) FILTER (WHERE accepted_at IS NOT NULL) AS accepted,
              count(*) FILTER (WHERE accepted_at IS NOT NULL OR cancel_reason IN ('not_accepted_in_time', 'merchant_declined')) AS total
       FROM orders.orders WHERE store_id = $1 AND placed_at > $2::timestamptz - interval '90 days'`,
      [storeId, at],
    );
    const total = Number(found.rows[0].total);
    return total ? Math.floor((Number(found.rows[0].accepted) * 10_000) / total) : null;
  }

  async expireUnaccepted(client: PoolClient): Promise<string[]> {
    const due = await client.query<OrderRow>(
      `SELECT ${COLUMNS} FROM orders.orders WHERE status = 'placed' AND accept_by < $1 ORDER BY accept_by
       LIMIT 200 FOR UPDATE SKIP LOCKED`,
      [this.now()],
    );
    for (const row of due.rows) {
      await this.cancelRow(client, row, 'not_accepted_in_time');
      await this.deps.offers.recordMissedConfirmation(client, row.store_id);
    }
    return due.rows.map((r) => r.id);
  }

  private async cancelRow(client: PoolClient, row: OrderRow, reason: CancelReason): Promise<OrderRow> {
    const updated = await client.query<OrderRow>(
      `UPDATE orders.orders SET status = 'cancelled', cancelled_at = $2, cancel_reason = $3, payment_status = 'refunded'
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [row.id, this.now(), reason],
    );
    await this.publish(client, updated.rows[0], 'order.cancelled', {
      reason,
      totalKobo: Number(row.subtotal_kobo),
    });
    return updated.rows[0];
  }

  private async find(
    db: Db,
    caller: Caller,
    orderId: string,
    lock = false,
  ): Promise<{ row: OrderRow; viewer: 'shopper' | 'store' }> {
    if (!UUID.test(orderId)) throw failure(404, 'not_found', 'No such order');
    const found = await db.query<OrderRow>(
      `SELECT ${COLUMNS} FROM orders.orders WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [orderId],
    );
    const row = found.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such order');
    if (row.customer_user_id === caller.id && !caller.storeId) return { row, viewer: 'shopper' };
    if (await this.deps.roleAt(db, caller, row.store_id)) return { row, viewer: 'store' };
    throw failure(404, 'not_found', 'No such order');
  }

  private async forStaff(client: PoolClient, caller: Caller, orderId: string, allowed: OrderStatus[]): Promise<OrderRow> {
    const { row, viewer } = await this.find(client, caller, orderId, true);
    if (viewer !== 'store') throw failure(403, 'forbidden', 'Only the store can do this');
    if (!allowed.includes(row.status)) throw failure(409, `order_${row.status}`, `The order is ${row.status}`);
    return row;
  }

  private async lines(db: Db, orderId: string): Promise<LineRow[]> {
    const found = await db.query<LineRow>(
      'SELECT offer_id, product_id, name, quantity, unit_price_kobo FROM orders.order_lines WHERE order_id = $1 ORDER BY line_no',
      [orderId],
    );
    return found.rows;
  }

  private async publish(client: PoolClient, row: OrderRow, eventType: string, extra: Record<string, unknown>): Promise<void> {
    await publishEvent(client, {
      schema: 'orders',
      aggregateType: 'order',
      aggregateId: row.id,
      eventType,
      payload: { orderId: row.id, storeId: row.store_id, shopperId: row.customer_user_id, ...extra },
    });
  }

  private async view(db: Db, row: OrderRow, viewer: 'shopper' | 'store'): Promise<Order> {
    const lines = await this.lines(db, row.id);
    const total = Number(row.subtotal_kobo);
    let pointsEarned = 0;
    if (row.status === 'handed_over') {
      const rate = await this.deps.offers.pointsRateOf(db, row.store_id);
      pointsEarned = Math.floor((total * rate) / 10_000 / POINT_VALUE_KOBO);
    }
    const live = row.status !== 'cancelled' && row.status !== 'handed_over';
    return {
      id: row.id,
      clientOrderId: row.client_order_id ?? row.id,
      storeId: row.store_id,
      storeName: (await this.deps.offers.nameOf(row.store_id, db)) ?? '',
      shopperId: row.customer_user_id,
      lines: lines.map((l) => ({
        productId: l.product_id,
        name: l.name,
        quantity: l.quantity,
        unitPriceKobo: Number(l.unit_price_kobo),
        lineTotalKobo: l.quantity * Number(l.unit_price_kobo),
      })),
      totalKobo: total,
      commissionKobo: commissionOn(total),
      fulfilment: 'pickup',
      status: row.status,
      paymentStatus: row.payment_status,
      acceptBy: row.accept_by.toISOString(),
      handoverCode: viewer === 'shopper' && live ? this.code(row.id) : null,
      cancelReason: row.cancel_reason ? (REASON_VIEW[row.cancel_reason] ?? 'other') : null,
      saleId: row.sale_id,
      pointsEarned,
      placedAt: row.placed_at.toISOString(),
    };
  }
}
