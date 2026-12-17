import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent, type EventRecord, type Subscriber } from '../../events.js';
import type { PaymentPartner, TransferNotice } from './partners.js';

type Db = Pool | PoolClient;
type AccountRef = {
  ownerType: 'shopper' | 'merchant' | 'chappi' | 'partner';
  ownerId?: string | null;
  purpose: 'cash_at_partner' | 'orders_held' | 'merchant_payable';
};

export interface OrderView {
  id: string;
  storeId: string;
  shopperId: string;
  totalKobo: number;
  status: string;
  acceptBy: string;
}

export interface OrderPaymentsDependencies {
  pool: Pool;
  partner: PaymentPartner;
  // The order as its shopper sees it (Orders).
  orders: { get(db: Db, caller: Caller, orderId: string): Promise<OrderView> };
  // Refuses unless the shopper approved with the PIN or fingerprint (Identity).
  approve: (db: Db, userId: string, approval: unknown) => Promise<void>;
  // Transfers that fund a brand's campaign wallet, by their 'wallet:' reference (Campaigns).
  walletFunding?: (client: PoolClient, notice: TransferNotice & { partner: string }) => Promise<{ recorded: boolean }>;
  // Postings, points and the merchant fee with its cap (Ledger).
  ledger: {
    post(
      client: PoolClient,
      posting: {
        kind: 'collection' | 'order_settlement' | 'order_refund';
        idempotencyKey: string;
        entries: { account: AccountRef; amountKobo: number }[];
        source?: { type: string; id?: string; eventId?: string };
      },
    ): Promise<{ transactionId: string }>;
    pointsOf(db: Db, shopperId: string): Promise<number>;
    spendPoints(
      client: PoolClient,
      request: {
        shopperId: string;
        points: number;
        idempotencyKey: string;
        to: AccountRef;
        kind?: 'redemption';
        source?: { type: string; id?: string; eventId?: string };
      },
    ): Promise<unknown>;
    chargeMerchantFee(
      client: PoolClient,
      request: {
        storeId: string;
        line: 'order_commission';
        baseKobo: number;
        idempotencyKey: string;
        source?: { type: string; id?: string; eventId?: string };
      },
    ): Promise<unknown>;
  };
}

// The API's OrderPayment (packages/contracts).
export interface OrderPayment {
  orderId: string;
  amountKobo: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  expiresAt: string;
  paid: boolean;
}

interface CheckoutRow {
  id: string;
  order_id: string;
  store_id: string;
  payer_id: string;
  method: 'transfer' | 'points';
  amount_kobo: string;
  status: 'initiated' | 'paid' | 'failed' | 'refunded';
  bank_name: string | null;
  account_number: string | null;
  account_name: string | null;
  expires_at: Date | null;
  partner_ref: string | null;
  refund_kobo: string;
}

const COLUMNS = `id, order_id, store_id, payer_id, method, amount_kobo, status, bank_name, account_number,
  account_name, expires_at, partner_ref, refund_kobo`;
const HELD: AccountRef = { ownerType: 'chappi', purpose: 'orders_held' };
const OPEN: string[] = ['placed', 'accepted', 'ready'];

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

export const pointsToPay = (kobo: number) => Math.ceil(kobo / POINT_VALUE_KOBO);

// Paying for pickup orders (model: Payments, flow 2). Chappi holds the money until the order is
// handed over, then settles it to the store less the commission, or refunds it on cancel.
export class OrderPayments {
  constructor(private readonly deps: OrderPaymentsDependencies) {}

  async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.deps.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  order(db: Db, caller: Caller, orderId: string): Promise<OrderView> {
    return this.deps.orders.get(db, caller, orderId);
  }

  private cash(): AccountRef {
    return { ownerType: 'partner', purpose: 'cash_at_partner' };
  }

  private async live(db: Db, orderId: string, lock = false): Promise<CheckoutRow | null> {
    const found = await db.query<CheckoutRow>(
      `SELECT ${COLUMNS} FROM payments.checkouts WHERE order_id = $1 AND status IN ('initiated', 'paid')${lock ? ' FOR UPDATE' : ''}`,
      [orderId],
    );
    return found.rows[0] ?? null;
  }

  // The one-time account for paying this order by transfer, opened the first time it is asked.
  async transferDetails(client: PoolClient, caller: Caller, orderId: string): Promise<OrderPayment> {
    const order = await this.deps.orders.get(client, caller, orderId);
    if (order.shopperId !== caller.id) throw failure(404, 'not_found', 'No such order');
    const existing = await this.live(client, order.id, true);
    if (existing?.method === 'points') throw failure(409, 'paid_with_points', 'This order is paid with points');
    if (existing) return this.view(existing);
    if (!OPEN.includes(order.status)) throw failure(409, `order_${order.status}`, `The order is ${order.status}`);
    const made = await client.query<CheckoutRow>(
      `INSERT INTO payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method, bank_name,
              account_number, account_name, expires_at)
       VALUES ($1, $2, 'order', $3, $4, $5, 'transfer', '-', '0000000000', '-', $6)
       RETURNING ${COLUMNS}`,
      [order.id, order.storeId, caller.id, this.deps.partner.name, order.totalKobo, new Date(order.acceptBy)],
    );
    const checkout = made.rows[0];
    const account = await this.deps.partner.openOrderAccount({
      reference: checkout.id,
      amountKobo: order.totalKobo,
      accountName: `CHAPPI ORDER ${order.id.replace(/-/g, '').slice(-6).toUpperCase()}`,
      expiresAt: new Date(order.acceptBy),
    });
    const updated = await client.query<CheckoutRow>(
      `UPDATE payments.checkouts SET bank_name = $2, account_number = $3, account_name = $4, partner_ref = $5
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [checkout.id, account.bankName, account.accountNumber, account.accountName, account.partnerRef],
    );
    return this.view(updated.rows[0]);
  }

  // Points pay the order when it is handed over; until then nothing is spent, so a cancel needs
  // no refund. The shopper approves now, with the PIN or fingerprint.
  async payWithPoints(client: PoolClient, caller: Caller, orderId: string, body: Record<string, unknown>): Promise<void> {
    const order = await this.deps.orders.get(client, caller, orderId);
    if (order.shopperId !== caller.id) throw failure(404, 'not_found', 'No such order');
    if (!OPEN.includes(order.status)) throw failure(409, `order_${order.status}`, `The order is ${order.status}`);
    const existing = await this.live(client, order.id, true);
    if (existing && (existing.method === 'points' || existing.status === 'paid')) {
      throw failure(409, 'not_payable', 'This order is already paid');
    }
    // A wrong PIN counts even though this request fails, so the check runs outside it.
    await this.deps.approve(this.deps.pool, caller.id, body.approval);
    if ((await this.deps.ledger.pointsOf(client, caller.id)) < pointsToPay(order.totalKobo)) {
      throw failure(409, 'not_enough_points', 'Not enough points for this order');
    }
    if (existing) await client.query(`UPDATE payments.checkouts SET status = 'failed' WHERE id = $1`, [existing.id]);
    await client.query(
      `INSERT INTO payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method, status)
       VALUES ($1, $2, 'order', $3, 'chappi_points', $4, 'points', 'paid')`,
      [order.id, order.storeId, caller.id, order.totalKobo],
    );
  }

  // The partner's notice of a transfer: recorded once per transfer, held for Chappi, and the
  // checkout marked paid when the whole amount is in.
  async receiveTransfer(
    client: PoolClient,
    partner: string,
    headers: Record<string, string | string[] | undefined>,
    body: unknown,
  ): Promise<{ recorded: boolean }> {
    if (partner !== this.deps.partner.name) throw failure(404, 'not_found', 'No such partner');
    const notice = this.deps.partner.readTransferNotice(headers, body);
    if (!notice) throw failure(401, 'bad_signature', 'The callback signature does not match');
    if (notice.reference.startsWith('wallet:')) {
      if (!this.deps.walletFunding) throw failure(404, 'not_found', 'No such wallet');
      return this.deps.walletFunding(client, { ...notice, partner: this.deps.partner.name });
    }
    const found = await client.query<CheckoutRow>(`SELECT ${COLUMNS} FROM payments.checkouts WHERE id::text = $1 FOR UPDATE`, [
      notice.reference,
    ]);
    const checkout = found.rows[0];
    if (!checkout || checkout.method !== 'transfer') throw failure(404, 'not_found', 'No such checkout');
    const collected = await client.query<{ id: string }>(
      `INSERT INTO payments.collections (store_id, partner, partner_ref, amount_kobo, received_at, checkout_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (partner, partner_ref) DO NOTHING RETURNING id`,
      [checkout.store_id, this.deps.partner.name, notice.partnerRef, notice.amountKobo, notice.paidAt, checkout.id],
    );
    if (!collected.rows[0]) return { recorded: false };
    const posted = await this.deps.ledger.post(client, {
      kind: 'collection',
      idempotencyKey: `collection:${this.deps.partner.name}:${notice.partnerRef}`,
      entries: [
        { account: this.cash(), amountKobo: notice.amountKobo },
        { account: HELD, amountKobo: -notice.amountKobo },
      ],
      source: { type: 'checkout', id: checkout.id },
    });
    await client.query('UPDATE payments.collections SET ledger_transaction_id = $2 WHERE id = $1', [
      collected.rows[0].id,
      posted.transactionId,
    ]);
    const paidInFull = checkout.status === 'initiated' && notice.amountKobo >= Number(checkout.amount_kobo);
    if (paidInFull) {
      await client.query(`UPDATE payments.checkouts SET status = 'paid' WHERE id = $1`, [checkout.id]);
    } else {
      // Too little, or for a checkout no longer open: it goes back to the payer.
      await this.queueRefund(client, checkout, notice.amountKobo, `collection:${notice.partnerRef}`);
    }
    await publishEvent(client, {
      schema: 'payments',
      aggregateType: 'checkout',
      aggregateId: checkout.id,
      eventType: 'payment.received',
      payload: {
        checkoutId: checkout.id,
        orderId: checkout.order_id,
        storeId: checkout.store_id,
        amountKobo: notice.amountKobo,
        paidInFull,
      },
    });
    return { recorded: true };
  }

  // Handover: points are spent now, held money goes to the store, and the commission is charged
  // within the store's monthly fee cap. What was paid over the final total goes back.
  async settle(client: PoolClient, event: { orderId: string; storeId: string; shopperId: string; totalKobo: number }, eventId: string): Promise<void> {
    const checkout = await this.live(client, event.orderId, true);
    if (!checkout || checkout.status !== 'paid') return;
    const source = { type: 'order', id: event.orderId, eventId };
    if (checkout.method === 'points') {
      await this.deps.ledger.spendPoints(client, {
        shopperId: event.shopperId,
        points: pointsToPay(event.totalKobo),
        idempotencyKey: `order-points:${event.orderId}`,
        to: HELD,
        kind: 'redemption',
        source,
      });
    }
    // Points pay in whole points, so the store gets their full value; a transfer pays the total.
    const held = checkout.method === 'points' ? pointsToPay(event.totalKobo) * POINT_VALUE_KOBO : Number(checkout.amount_kobo);
    const toStore = checkout.method === 'points' ? held : event.totalKobo;
    await this.deps.ledger.post(client, {
      kind: 'order_settlement',
      idempotencyKey: `order-settlement:${event.orderId}`,
      entries: [
        { account: HELD, amountKobo: toStore },
        { account: { ownerType: 'merchant', ownerId: event.storeId, purpose: 'merchant_payable' }, amountKobo: -toStore },
      ],
      source,
    });
    if (checkout.method === 'transfer' && held > event.totalKobo) {
      await this.queueRefund(client, checkout, held - event.totalKobo, `order-shortfall:${event.orderId}`);
    }
    await this.deps.ledger.chargeMerchantFee(client, {
      storeId: event.storeId,
      line: 'order_commission',
      baseKobo: event.totalKobo,
      idempotencyKey: `order-commission:${event.orderId}`,
      source,
    });
  }

  // Cancel: a paid transfer goes back in full; points were never spent.
  async cancel(client: PoolClient, orderId: string): Promise<void> {
    const checkout = await this.live(client, orderId, true);
    if (!checkout) return;
    if (checkout.method === 'transfer' && checkout.status === 'paid') {
      await this.queueRefund(client, checkout, Number(checkout.amount_kobo), `order-cancel:${orderId}`);
      await client.query(`UPDATE payments.checkouts SET status = 'refunded' WHERE id = $1`, [checkout.id]);
      return;
    }
    await client.query(`UPDATE payments.checkouts SET status = $2 WHERE id = $1`, [
      checkout.id,
      checkout.method === 'points' ? 'refunded' : 'failed',
    ]);
  }

  // The ledger moves the refund out of what Chappi holds now; the partner sends it next.
  private async queueRefund(client: PoolClient, checkout: CheckoutRow, amountKobo: number, key: string): Promise<void> {
    await this.deps.ledger.post(client, {
      kind: 'order_refund',
      idempotencyKey: `order-refund:${key}`,
      entries: [
        { account: HELD, amountKobo },
        { account: this.cash(), amountKobo: -amountKobo },
      ],
      source: { type: 'checkout', id: checkout.id },
    });
    await client.query(
      'UPDATE payments.checkouts SET refund_kobo = LEAST(amount_kobo, refund_kobo + $2) WHERE id = $1',
      [checkout.id, amountKobo],
    );
  }

  // Sends queued refunds through the partner. Run by a scheduled worker; returns how many went.
  async sendRefunds(): Promise<number> {
    const due = await this.deps.pool.query<CheckoutRow>(
      `SELECT ${COLUMNS} FROM payments.checkouts WHERE refund_kobo > 0 AND refund_sent_at IS NULL AND method = 'transfer' LIMIT 50`,
    );
    let sent = 0;
    for (const checkout of due.rows) {
      const result = await this.deps.partner.refund({
        reference: checkout.id,
        partnerRef: checkout.partner_ref ?? checkout.id,
        amountKobo: Number(checkout.refund_kobo),
      });
      await this.deps.pool.query(
        'UPDATE payments.checkouts SET refund_partner_ref = $2, refund_sent_at = now() WHERE id = $1 AND refund_sent_at IS NULL',
        [checkout.id, result.partnerRef],
      );
      sent += 1;
    }
    return sent;
  }

  private view(row: CheckoutRow): OrderPayment {
    return {
      orderId: row.order_id,
      amountKobo: Number(row.amount_kobo),
      bankName: row.bank_name ?? '',
      accountNumber: row.account_number ?? '',
      accountName: row.account_name ?? '',
      expiresAt: (row.expires_at ?? new Date()).toISOString(),
      paid: row.status === 'paid',
    };
  }
}

export const PAYMENTS_ORDERS_SUBSCRIBER = 'payments.orders';

// Payments follows the order: handover settles, cancel refunds.
export function ordersSubscriberFor(payments: OrderPayments): Subscriber {
  return {
    name: PAYMENTS_ORDERS_SUBSCRIBER,
    async handle(event: EventRecord, client) {
      const payload = event.payload as { orderId: string; storeId: string; shopperId: string; totalKobo: number };
      if (event.event_type === 'order.handed_over') await payments.settle(client, payload, event.id);
      if (event.event_type === 'order.cancelled') await payments.cancel(client, payload.orderId);
    },
  };
}
