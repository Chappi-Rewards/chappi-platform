import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DISTRIBUTOR_PAYMENT_MAX_DAYS, SHOP_ACTIVATION_BONUS_KOBO } from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;
type Status = 'placed' | 'accepted' | 'declined' | 'dispatched' | 'delivered' | 'disputed' | 'cancelled';
type Product = { id: string; name: string; size: string; status: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 86_400_000;
const DONE: Status[] = ['delivered', 'disputed'];

export interface SupplyDependencies {
  pool: Pool;
  // Distributors a signed-in user works for (Identity).
  suppliersOf: (caller: Caller) => Promise<string[]>;
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  stores: {
    store(db: Db, storeId: string): Promise<{ id: string; name: string; city: string; area: string; landmark: string | null }>;
    receiveRestock(client: PoolClient, receipt: { restockId: string; storeId: string; at: Date; lines: { productId: string; quantity: number }[] }): Promise<void>;
  };
  products: { sellable(db: Db, productId: string): Promise<Product | null>; view(db: Db, productId: string): Promise<Product> };
  // Verified units of a product sold at a store since a time, and whether the store has sold yet.
  sales: {
    unitsSold(db: Db, storeId: string, productId: string, since: Date): Promise<number>;
    storeActivity(db: Db, storeId: string): Promise<{ lastSaleAt: string | null }>;
  };
  // Stock credit from the finance partner (Credit rail).
  credit: {
    available(db: Db, storeId: string): Promise<number>;
    draw(client: PoolClient, input: { storeId: string; amountKobo: number; restockId: string; supplierId: string }): Promise<void>;
  };
  campaigns: {
    forDistributor(db: Db, productIds: string[], storeIds: string[]): Promise<
      { campaignId: string; brandName: string; name: string; productIds: string[]; startsOn: string; endsOn: string; status: 'scheduled' | 'live' | 'paused'; storesJoined: number }[]
    >;
  };
  ledger: {
    feeFor(db: Db, line: 'restock_routing', baseKobo: number, at: Date): Promise<{ feeKobo: number; scheduleId: string }>;
    post(
      client: PoolClient,
      posting: {
        kind: 'routing_fee';
        idempotencyKey: string;
        entries: (
          | { account: { ownerType: 'supplier'; ownerId: string; purpose: 'supplier_payable' }; amountKobo: number }
          | { account: { ownerType: 'chappi'; purpose: 'revenue'; revenueLine: 'restock_routing' }; amountKobo: number; feeScheduleId: string }
        )[];
        source?: { type: string; id?: string };
        occurredAt?: Date;
      },
    ): Promise<{ transactionId: string }>;
  };
  now?: () => Date;
}

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

const lagos = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);

interface OrderRow {
  id: string;
  client_order_id: string | null;
  store_id: string;
  supplier_id: string;
  supplier_name: string;
  status: Status;
  total_kobo: string;
  payment: 'pay_on_delivery' | 'stock_credit';
  window_from: Date | null;
  window_to: Date | null;
  decline_reason: string | null;
  delivered_kobo: string | null;
  routing_fee_kobo: string | null;
  placed_at: Date;
  delivered_confirmed_at: Date | null;
}

const ORDER_COLUMNS = `o.id, o.client_order_id, o.store_id, o.supplier_id, s.name AS supplier_name, o.status, o.total_kobo,
  o.payment, lower(o.delivery_window) AS window_from, upper(o.delivery_window) AS window_to, o.decline_reason,
  o.delivered_kobo, o.routing_fee_kobo, o.placed_at, o.delivered_confirmed_at`;

// Restock routing (flows/restock.md): a store orders from a distributor that serves it; the
// distributor accepts with a delivery window or declines with a reason; the store confirms what
// arrived, which goes into its stock and is the only thing the 1% routing fee is charged on.
export class Supply {
  constructor(private readonly deps: SupplyDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async storeStaff(db: Db, caller: Caller, storeId: string): Promise<void> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    if (!(await this.deps.roleAt(db, caller, storeId))) throw failure(403, 'forbidden', 'Not your store');
  }

  private async distributor(caller: Caller, supplierId: string, db: Db = this.deps.pool): Promise<void> {
    const known = UUID.test(supplierId) ? await db.query('SELECT 1 FROM supply.suppliers WHERE id = $1', [supplierId]) : { rows: [] };
    if (!known.rows[0]) throw failure(404, 'not_found', 'No such distributor');
    if (!(await this.deps.suppliersOf(caller)).includes(supplierId)) throw failure(403, 'forbidden', 'Only this distributor can see its figures');
  }

  private async supplierView(db: Db, id: string) {
    const found = await db.query<{ id: string; name: string; categories: string[]; cities: string[] }>(
      'SELECT id, name, categories, cities FROM supply.suppliers WHERE id = $1',
      [id],
    );
    const row = found.rows[0];
    return { id: row.id, name: row.name, categories: row.categories, areas: row.cities.map((c) => c[0].toUpperCase() + c.slice(1)) };
  }

  async suppliersFor(db: Db, caller: Caller, storeId: string) {
    await this.storeStaff(db, caller, storeId);
    const found = await db.query<{ supplier_id: string }>(
      `SELECT l.supplier_id FROM supply.supplier_stores l JOIN supply.suppliers s ON s.id = l.supplier_id
       WHERE l.store_id = $1 AND s.status = 'active' ORDER BY s.name`,
      [storeId],
    );
    const items = [];
    for (const row of found.rows) items.push(await this.supplierView(db, row.supplier_id));
    return { items };
  }

  private async offerView(db: Db, row: { supplier_id: string; product_id: string; price_kobo: string; min_order_qty: number }) {
    return {
      supplierId: row.supplier_id,
      product: await this.deps.products.view(db, row.product_id),
      priceKobo: Number(row.price_kobo),
      minimumQuantity: row.min_order_qty,
    };
  }

  async offers(db: Db, supplierId: string) {
    const known = UUID.test(supplierId) ? await db.query('SELECT 1 FROM supply.suppliers WHERE id = $1', [supplierId]) : { rows: [] };
    if (!known.rows[0]) throw failure(404, 'not_found', 'No such distributor');
    const found = await db.query<{ supplier_id: string; product_id: string; price_kobo: string; min_order_qty: number }>(
      `SELECT supplier_id, product_id, price_kobo, min_order_qty FROM supply.supplier_offers WHERE supplier_id = $1 AND active ORDER BY updated_at DESC`,
      [supplierId],
    );
    const items = [];
    for (const row of found.rows) items.push(await this.offerView(db, row));
    return { items };
  }

  async setOffer(client: PoolClient, caller: Caller, supplierId: string, productId: string, body: Record<string, unknown>) {
    await this.distributor(caller, supplierId, client);
    const product = UUID.test(productId) ? await this.deps.products.sellable(client, productId) : null;
    if (!product || product.status !== 'live') throw failure(404, 'not_found', 'Map the product to a live catalogue product first');
    const { priceKobo, minimumQuantity } = body;
    if (!Number.isSafeInteger(priceKobo) || (priceKobo as number) < 1 || !Number.isSafeInteger(minimumQuantity) || (minimumQuantity as number) < 1) {
      throw failure(400, 'invalid_offer', 'Price and minimum order must be whole numbers above zero');
    }
    const saved = await client.query<{ supplier_id: string; product_id: string; price_kobo: string; min_order_qty: number }>(
      `INSERT INTO supply.supplier_offers (supplier_id, product_id, price_kobo, min_order_qty, active, updated_at)
       VALUES ($1, $2, $3, $4, true, $5)
       ON CONFLICT (supplier_id, product_id) DO UPDATE SET price_kobo = excluded.price_kobo, min_order_qty = excluded.min_order_qty,
         active = true, updated_at = excluded.updated_at
       RETURNING supplier_id, product_id, price_kobo, min_order_qty`,
      [supplierId, productId, priceKobo, minimumQuantity, this.now()],
    );
    await publishEvent(client, {
      schema: 'supply',
      aggregateType: 'supplier_offer',
      aggregateId: supplierId,
      eventType: 'supplier_offer.set',
      payload: { supplierId, productId, priceKobo, minimumQuantity },
    });
    return this.offerView(client, saved.rows[0]);
  }

  private async order(db: Db, id: string, lock = false): Promise<OrderRow | null> {
    if (!UUID.test(id)) return null;
    const found = await db.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM supply.restock_orders o JOIN supply.suppliers s ON s.id = o.supplier_id WHERE o.id = $1${lock ? ' FOR UPDATE OF o' : ''}`,
      [id],
    );
    return found.rows[0] ?? null;
  }

  private async orderView(db: Db, row: OrderRow) {
    const lines = await db.query<{ product_id: string; quantity: number; unit_price_kobo: string; received_quantity: number | null }>(
      'SELECT product_id, quantity, unit_price_kobo, received_quantity FROM supply.restock_lines WHERE restock_id = $1 ORDER BY id',
      [row.id],
    );
    const store = await this.deps.stores.store(db, row.store_id);
    const viewLines = [];
    for (const l of lines.rows) {
      const product = await this.deps.products.view(db, l.product_id);
      viewLines.push({
        productId: l.product_id,
        name: `${product.name} ${product.size}`,
        quantity: l.quantity,
        unitPriceKobo: Number(l.unit_price_kobo),
        lineTotalKobo: Number(l.unit_price_kobo) * l.quantity,
        receivedQuantity: l.received_quantity,
      });
    }
    const delivered = row.delivered_kobo === null ? null : Number(row.delivered_kobo);
    const fee = row.routing_fee_kobo === null ? (delivered === null ? null : 0) : Number(row.routing_fee_kobo);
    return {
      id: row.id,
      clientOrderId: row.client_order_id ?? row.id,
      storeId: row.store_id,
      storeName: store.name,
      supplierId: row.supplier_id,
      supplierName: row.supplier_name,
      lines: viewLines,
      totalKobo: Number(row.total_kobo),
      payment: row.payment,
      status: row.status === 'cancelled' ? 'declined' : row.status,
      deliveryWindow: row.window_from && row.window_to ? { from: row.window_from.toISOString(), to: row.window_to.toISOString() } : null,
      declineReason: row.decline_reason,
      deliveredKobo: delivered,
      routingFeeKobo: fee,
      supplierNetKobo: delivered === null ? null : delivered - (fee ?? 0),
      placedAt: row.placed_at.toISOString(),
    };
  }

  private async event(client: PoolClient, row: OrderRow, eventType: string, payload: Record<string, unknown> = {}) {
    await publishEvent(client, {
      schema: 'supply',
      aggregateType: 'restock_order',
      aggregateId: row.id,
      eventType,
      payload: { restockOrderId: row.id, storeId: row.store_id, supplierId: row.supplier_id, ...payload },
    });
  }

  async place(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>): Promise<{ order: unknown; created: boolean }> {
    await this.storeStaff(client, caller, storeId);
    const { clientOrderId, supplierId, lines, payment } = body;
    if (typeof clientOrderId !== 'string' || clientOrderId.length < 8 || clientOrderId.length > 64 || !Array.isArray(lines) || !lines.length) {
      throw failure(400, 'invalid_order', 'A restock order needs a clientOrderId and at least one line');
    }
    if (payment !== 'pay_on_delivery' && payment !== 'stock_credit') throw failure(400, 'invalid_payment', 'Pay on delivery or with stock credit');
    const earlier = await client.query<{ id: string }>('SELECT id FROM supply.restock_orders WHERE store_id = $1 AND client_order_id = $2', [storeId, clientOrderId]);
    if (earlier.rows[0]) return { order: await this.orderView(client, (await this.order(client, earlier.rows[0].id))!), created: false };
    const serves = typeof supplierId === 'string' && UUID.test(supplierId)
      ? await client.query(
          `SELECT 1 FROM supply.supplier_stores l JOIN supply.suppliers s ON s.id = l.supplier_id
           WHERE l.supplier_id = $1 AND l.store_id = $2 AND s.status = 'active'`,
          [supplierId, storeId],
        )
      : { rows: [] };
    if (!serves.rows[0]) throw failure(404, 'not_found', 'This distributor does not serve the store');
    const priced: { productId: string; quantity: number; unitPriceKobo: number }[] = [];
    for (const line of lines as { productId?: unknown; quantity?: unknown }[]) {
      const offer = typeof line?.productId === 'string' && UUID.test(line.productId)
        ? await client.query<{ price_kobo: string; min_order_qty: number }>(
            'SELECT price_kobo, min_order_qty FROM supply.supplier_offers WHERE supplier_id = $1 AND product_id = $2 AND active',
            [supplierId, line.productId],
          )
        : { rows: [] };
      const found = offer.rows[0];
      if (!found) throw failure(400, 'unknown_product', `The distributor does not carry ${String(line?.productId)}`);
      if (!Number.isSafeInteger(line.quantity) || (line.quantity as number) < found.min_order_qty) {
        throw failure(400, 'below_minimum', `Order at least ${found.min_order_qty} of ${String(line.productId)}`);
      }
      if (priced.some((p) => p.productId === line.productId)) throw failure(400, 'invalid_order', 'Each product once per order');
      priced.push({ productId: line.productId as string, quantity: line.quantity as number, unitPriceKobo: Number(found.price_kobo) });
    }
    const total = priced.reduce((sum, l) => sum + l.unitPriceKobo * l.quantity, 0);
    if (payment === 'stock_credit' && (await this.deps.credit.available(client, storeId)) < total) {
      throw failure(409, 'credit_not_available', 'Not enough stock credit for this order');
    }
    const made = await client.query<{ id: string }>(
      `INSERT INTO supply.restock_orders (store_id, supplier_id, total_kobo, client_order_id, payment, placed_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [storeId, supplierId, total, clientOrderId, payment, this.now()],
    );
    const id = made.rows[0].id;
    for (const l of priced) {
      await client.query('INSERT INTO supply.restock_lines (restock_id, product_id, quantity, unit_price_kobo) VALUES ($1, $2, $3, $4)', [
        id,
        l.productId,
        l.quantity,
        l.unitPriceKobo,
      ]);
    }
    const row = (await this.order(client, id))!;
    await this.event(client, row, 'restock.placed', { totalKobo: total, payment, placedBy: caller.id });
    return { order: await this.orderView(client, row), created: true };
  }

  private async page(db: Db, where: string, params: unknown[], query: { status?: string; cursor?: string; limit?: string }) {
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
    const start = Math.max(0, Number(query.cursor) || 0);
    const status = typeof query.status === 'string' && query.status ? query.status : null;
    const found = await db.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM supply.restock_orders o JOIN supply.suppliers s ON s.id = o.supplier_id
       WHERE ${where} AND ($${params.length + 1}::text IS NULL OR o.status = $${params.length + 1})
       ORDER BY o.placed_at DESC, o.id DESC OFFSET $${params.length + 2} LIMIT $${params.length + 3}`,
      [...params, status, start, limit + 1],
    );
    const items = [];
    for (const row of found.rows.slice(0, limit)) items.push(await this.orderView(db, row));
    return { items, nextCursor: found.rows.length > limit ? String(start + limit) : null };
  }

  async forStore(db: Db, caller: Caller, storeId: string, query: { status?: string; cursor?: string; limit?: string }) {
    await this.storeStaff(db, caller, storeId);
    return this.page(db, 'o.store_id = $1', [storeId], query);
  }

  async forSupplier(db: Db, caller: Caller, supplierId: string, query: { status?: string; cursor?: string; limit?: string }) {
    await this.distributor(caller, supplierId, db);
    return this.page(db, 'o.supplier_id = $1', [supplierId], query);
  }

  private async visible(db: Db, caller: Caller, row: OrderRow | null): Promise<OrderRow> {
    if (row) {
      if ((await this.deps.suppliersOf(caller)).includes(row.supplier_id)) return row;
      if (await this.deps.roleAt(db, caller, row.store_id)) return row;
    }
    throw failure(404, 'not_found', 'No such restock order');
  }

  async get(db: Db, caller: Caller, id: string) {
    return this.orderView(db, await this.visible(db, caller, await this.order(db, id)));
  }

  private async distributorAction(client: PoolClient, caller: Caller, id: string, from: Status = 'placed'): Promise<OrderRow> {
    const row = await this.order(client, id, true);
    if (!row) throw failure(404, 'not_found', 'No such restock order');
    if (!(await this.deps.suppliersOf(caller)).includes(row.supplier_id)) {
      await this.visible(client, caller, row);
      throw failure(403, 'forbidden', 'Only the distributor can do this');
    }
    if (row.status !== from) throw failure(409, `restock_${row.status}`, `The order is ${row.status}`);
    return row;
  }

  async accept(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const row = await this.distributorAction(client, caller, id);
    const from = Date.parse(String(body.from ?? ''));
    const to = Date.parse(String(body.to ?? ''));
    if (Number.isNaN(from) || Number.isNaN(to) || to <= from || from < this.now().getTime()) {
      throw failure(400, 'invalid_window', 'The delivery window must be in the future and end after it starts');
    }
    await client.query(`UPDATE supply.restock_orders SET status = 'accepted', accepted_at = $2, delivery_window = tstzrange($3, $4) WHERE id = $1`, [
      row.id,
      this.now(),
      new Date(from),
      new Date(to),
    ]);
    await this.event(client, row, 'restock.accepted', { from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    return this.orderView(client, (await this.order(client, row.id))!);
  }

  async decline(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const row = await this.distributorAction(client, caller, id);
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 200) throw failure(400, 'invalid_reason', 'Tell the store why');
    await client.query(`UPDATE supply.restock_orders SET status = 'declined', decline_reason = $2 WHERE id = $1`, [row.id, reason]);
    await this.event(client, row, 'restock.declined', { reason });
    return this.orderView(client, (await this.order(client, row.id))!);
  }

  // The order leaves the warehouse; the store can still confirm delivery as before.
  async dispatch(client: PoolClient, caller: Caller, id: string) {
    const row = await this.distributorAction(client, caller, id, 'accepted');
    await client.query(`UPDATE supply.restock_orders SET status = 'dispatched' WHERE id = $1`, [row.id]);
    await this.event(client, row, 'restock.dispatched');
    return this.orderView(client, (await this.order(client, row.id))!);
  }

  // The store confirms every line; received goods go into its stock and the routing fee is
  // charged to the distributor on their value. Bought on stock credit, the value is drawn from
  // the store's credit line and paid to the distributor by the finance partner.
  async confirmDelivery(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const row = await this.order(client, id, true);
    if (!row || !(await this.deps.roleAt(client, caller, row.store_id))) {
      if (row && (await this.deps.suppliersOf(caller)).includes(row.supplier_id)) throw failure(403, 'forbidden', 'Only the store confirms delivery');
      throw failure(404, 'not_found', 'No such restock order');
    }
    if (row.status !== 'accepted' && row.status !== 'dispatched') throw failure(409, `restock_${row.status}`, `The order is ${row.status}`);
    const lines = await client.query<{ id: string; product_id: string; quantity: number; unit_price_kobo: string }>(
      'SELECT id, product_id, quantity, unit_price_kobo FROM supply.restock_lines WHERE restock_id = $1 ORDER BY id',
      [row.id],
    );
    const received = Array.isArray(body.lines) ? (body.lines as { productId?: unknown; receivedQuantity?: unknown }[]) : [];
    if (received.length !== lines.rows.length) throw failure(400, 'invalid_confirmation', 'Confirm every line of the order');
    const counts = new Map<string, number>();
    for (const line of lines.rows) {
      const count = received.find((r) => r?.productId === line.product_id)?.receivedQuantity;
      if (!Number.isSafeInteger(count) || (count as number) < 0 || (count as number) > line.quantity) {
        throw failure(400, 'invalid_quantity', `Received quantity for ${line.product_id} must be 0 to ${line.quantity}`);
      }
      counts.set(line.product_id, count as number);
    }
    const now = this.now();
    let delivered = 0;
    for (const line of lines.rows) {
      const count = counts.get(line.product_id)!;
      delivered += count * Number(line.unit_price_kobo);
      await client.query('UPDATE supply.restock_lines SET received_quantity = $2 WHERE id = $1', [line.id, count]);
    }
    await this.deps.stores.receiveRestock(client, {
      restockId: row.id,
      storeId: row.store_id,
      at: now,
      lines: lines.rows.map((l) => ({ productId: l.product_id, quantity: counts.get(l.product_id)! })),
    });
    const fee = delivered > 0 ? await this.deps.ledger.feeFor(client, 'restock_routing', delivered, now) : null;
    const posted = fee && fee.feeKobo > 0
      ? await this.deps.ledger.post(client, {
          kind: 'routing_fee',
          idempotencyKey: `restock:${row.id}:routing_fee`,
          entries: [
            { account: { ownerType: 'supplier', ownerId: row.supplier_id, purpose: 'supplier_payable' }, amountKobo: fee.feeKobo },
            { account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: 'restock_routing' }, amountKobo: -fee.feeKobo, feeScheduleId: fee.scheduleId },
          ],
          source: { type: 'restock_order', id: row.id },
          occurredAt: now,
        })
      : null;
    if (row.payment === 'stock_credit' && delivered > 0) {
      await this.deps.credit.draw(client, { storeId: row.store_id, amountKobo: delivered, restockId: row.id, supplierId: row.supplier_id });
    }
    const status: Status = lines.rows.every((l) => counts.get(l.product_id) === l.quantity) ? 'delivered' : 'disputed';
    await client.query(
      `UPDATE supply.restock_orders SET status = $2, delivered_confirmed_at = $3, delivered_kobo = $4,
         routing_fee_kobo = $5, routing_fee_transaction_id = $6 WHERE id = $1`,
      [row.id, status, now, delivered, posted ? fee!.feeKobo : null, posted?.transactionId ?? null],
    );
    await this.event(client, row, `restock.${status}`, { deliveredKobo: delivered, routingFeeKobo: posted ? fee!.feeKobo : 0 });
    return this.orderView(client, (await this.order(client, row.id))!);
  }

  // Active distributors signed in a city (city launch condition).
  async signedIn(db: Db, city: string): Promise<number> {
    const found = await db.query<{ n: string }>(`SELECT count(*) AS n FROM supply.suppliers WHERE status = 'active' AND $1 = ANY (cities)`, [city]);
    return Number(found.rows[0].n);
  }

  // Distributors linked to a store (growth credit is paid to one of them).
  async linkedSuppliers(db: Db, storeId: string): Promise<string[]> {
    const found = await db.query<{ supplier_id: string }>('SELECT supplier_id FROM supply.supplier_stores WHERE store_id = $1', [storeId]);
    return found.rows.map((r) => r.supplier_id);
  }

  // Credit rail facts: the store's average weekly restock purchases over the last 8 weeks, and
  // what its open stock-credit orders hold.
  async creditFacts(db: Db, storeId: string, at: Date): Promise<{ averageWeeklyPurchasesKobo: number; openStockCreditKobo: number }> {
    const found = await db.query<{ delivered: string; open: string }>(
      `SELECT coalesce(sum(delivered_kobo) FILTER (WHERE delivered_confirmed_at > $2::timestamptz - interval '56 days'), 0) AS delivered,
              coalesce(sum(total_kobo) FILTER (WHERE payment = 'stock_credit' AND status IN ('placed', 'accepted', 'dispatched')), 0) AS open
       FROM supply.restock_orders WHERE store_id = $1`,
      [storeId, at],
    );
    return { averageWeeklyPurchasesKobo: Math.floor(Number(found.rows[0].delivered) / 8), openStockCreditKobo: Number(found.rows[0].open) };
  }

  // Distributor portal.
  async profile(db: Db, caller: Caller, supplierId: string) {
    await this.distributor(caller, supplierId, db);
    const supplier = await this.supplierView(db, supplierId);
    const sums = await db.query<{ stores: string; orders: string; delivered: string; fees: string; disputed: string; ordered: string; received: string }>(
      `SELECT (SELECT count(*) FROM supply.supplier_stores WHERE supplier_id = $1) AS stores,
              count(*) FILTER (WHERE o.status IN ('delivered', 'disputed')) AS orders,
              coalesce(sum(o.delivered_kobo), 0) AS delivered, coalesce(sum(o.routing_fee_kobo), 0) AS fees,
              count(*) FILTER (WHERE o.status = 'disputed') AS disputed,
              (SELECT coalesce(sum(l.quantity), 0) FROM supply.restock_lines l JOIN supply.restock_orders r ON r.id = l.restock_id
                WHERE r.supplier_id = $1 AND r.status IN ('delivered', 'disputed')) AS ordered,
              (SELECT coalesce(sum(l.received_quantity), 0) FROM supply.restock_lines l JOIN supply.restock_orders r ON r.id = l.restock_id
                WHERE r.supplier_id = $1 AND r.status IN ('delivered', 'disputed')) AS received
       FROM supply.restock_orders o WHERE o.supplier_id = $1`,
      [supplierId],
    );
    const s = sums.rows[0];
    return {
      supplierId,
      name: supplier.name,
      categories: supplier.categories,
      areas: supplier.areas,
      storesServed: Number(s.stores),
      ordersDelivered: Number(s.orders),
      deliveredKobo: Number(s.delivered),
      fillRateBps: Number(s.ordered) ? Math.floor((Number(s.received) * 10_000) / Number(s.ordered)) : null,
      disputedOrders: Number(s.disputed),
      routingFeesKobo: Number(s.fees),
    };
  }

  async storesOf(db: Db, caller: Caller, supplierId: string) {
    await this.distributor(caller, supplierId, db);
    const linked = await db.query<{ store_id: string }>('SELECT store_id FROM supply.supplier_stores WHERE supplier_id = $1 ORDER BY linked_at', [supplierId]);
    const items = [];
    for (const { store_id: storeId } of linked.rows) {
      const store = await this.deps.stores.store(db, storeId);
      const orders = await db.query<OrderRow>(
        `SELECT ${ORDER_COLUMNS} FROM supply.restock_orders o JOIN supply.suppliers s ON s.id = o.supplier_id
         WHERE o.supplier_id = $1 AND o.store_id = $2 ORDER BY o.placed_at`,
        [supplierId, storeId],
      );
      const done = orders.rows.filter((o) => DONE.includes(o.status));
      const lines = done.length
        ? await db.query<{ product_id: string; received: string; first: Date }>(
            `SELECT l.product_id, sum(l.received_quantity) AS received, min(r.delivered_confirmed_at) AS first
             FROM supply.restock_lines l JOIN supply.restock_orders r ON r.id = l.restock_id
             WHERE r.id = ANY ($1::uuid[]) GROUP BY l.product_id ORDER BY l.product_id`,
            [done.map((o) => o.id)],
          )
        : { rows: [] };
      const products = [];
      for (const line of lines.rows) {
        const product = await this.deps.products.view(db, line.product_id);
        products.push({
          productId: line.product_id,
          name: `${product.name} ${product.size}`,
          unitsDelivered: Number(line.received),
          unitsSold: await this.deps.sales.unitsSold(db, storeId, line.product_id, line.first),
        });
      }
      const last = done.map((o) => o.delivered_confirmed_at!).sort((a, b) => a.getTime() - b.getTime()).at(-1);
      items.push({
        storeId,
        name: store.name,
        city: store.city,
        area: store.area,
        landmark: store.landmark ?? '',
        orders: orders.rows.length,
        deliveredKobo: done.reduce((sum, o) => sum + Number(o.delivered_kobo ?? 0), 0),
        lastDeliveredOn: last ? lagos(last) : null,
        products,
      });
    }
    return { items };
  }

  async settlements(db: Db, caller: Caller, supplierId: string) {
    await this.distributor(caller, supplierId, db);
    const found = await db.query<OrderRow>(
      `SELECT ${ORDER_COLUMNS} FROM supply.restock_orders o JOIN supply.suppliers s ON s.id = o.supplier_id
       WHERE o.supplier_id = $1 AND o.status IN ('delivered', 'disputed') ORDER BY o.delivered_confirmed_at DESC`,
      [supplierId],
    );
    const items: { restockOrderId: string; storeName: string; deliveredKobo: number; routingFeeKobo: number; netKobo: number; paidBy: 'store' | 'bank_stock_credit'; paidOn: string }[] = [];
    for (const o of found.rows) {
      const delivered = Number(o.delivered_kobo ?? 0);
      const fee = Number(o.routing_fee_kobo ?? 0);
      items.push({
        restockOrderId: o.id,
        storeName: (await this.deps.stores.store(db, o.store_id)).name,
        deliveredKobo: delivered,
        routingFeeKobo: fee,
        netKobo: delivered - fee,
        paidBy: o.payment === 'stock_credit' ? 'bank_stock_credit' : 'store',
        paidOn: lagos(new Date(o.delivered_confirmed_at!.getTime() + DISTRIBUTOR_PAYMENT_MAX_DAYS * DAY_MS)),
      });
    }
    const sum = (pick: (s: (typeof items)[number]) => number): number => items.reduce((acc, s) => acc + pick(s), 0);
    return { items, deliveredKobo: sum((s) => s.deliveredKobo), routingFeesKobo: sum((s) => s.routingFeeKobo), netKobo: sum((s) => s.netKobo) };
  }

  async campaignsFor(db: Db, caller: Caller, supplierId: string) {
    await this.distributor(caller, supplierId, db);
    const carried = await db.query<{ product_id: string }>('SELECT product_id FROM supply.supplier_offers WHERE supplier_id = $1 AND active', [supplierId]);
    const stores = await db.query<{ store_id: string }>('SELECT store_id FROM supply.supplier_stores WHERE supplier_id = $1', [supplierId]);
    if (!carried.rows.length || !stores.rows.length) return { items: [] };
    return {
      items: await this.deps.campaigns.forDistributor(
        db,
        carried.rows.map((r) => r.product_id),
        stores.rows.map((r) => r.store_id),
      ),
    };
  }

  // Reps who brought shops; a shop is activated by its first verified sale.
  async reps(db: Db, caller: Caller, supplierId: string) {
    await this.distributor(caller, supplierId, db);
    const reps = await db.query<{ id: string; name: string }>('SELECT id, name FROM supply.supplier_reps WHERE supplier_id = $1 ORDER BY name', [supplierId]);
    const items = [];
    for (const rep of reps.rows) {
      const shops = await db.query<{ store_id: string }>('SELECT store_id FROM supply.supplier_stores WHERE rep_id = $1', [rep.id]);
      let activated = 0;
      for (const shop of shops.rows) if ((await this.deps.sales.storeActivity(db, shop.store_id)).lastSaleAt) activated += 1;
      items.push({ id: rep.id, name: rep.name, shopsBrought: shops.rows.length, shopsActivated: activated, bonusEarnedKobo: activated * SHOP_ACTIVATION_BONUS_KOBO });
    }
    return { items };
  }
}
