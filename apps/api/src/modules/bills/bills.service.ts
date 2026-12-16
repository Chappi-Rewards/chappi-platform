import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';
import type { Biller, BillKind, BillsPartner } from './partners.js';

type Db = Pool | PoolClient;
type AccountRef = {
  ownerType: 'merchant' | 'chappi' | 'partner';
  ownerId?: string | null;
  purpose: 'partner_float' | 'merchant_payable';
};

export interface BillsDependencies {
  pool: Pool;
  partner: BillsPartner;
  // Customer numbers and tokens are kept encrypted (Identity's field cipher).
  cipher: { encrypt(plain: string): Buffer; decrypt(sealed: Buffer): string };
  // Refuses unless the shopper approved with the PIN or fingerprint (Identity).
  approve: (db: Db, userId: string, approval: unknown) => Promise<void>;
  // The store a merchant caller acts for, and their role there (Identity).
  storeOf: (caller: Caller) => Promise<string | null>;
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  ledger: {
    pointsOf(db: Db, shopperId: string): Promise<number>;
    spendPoints(
      client: PoolClient,
      request: {
        shopperId: string;
        points: number;
        idempotencyKey: string;
        to: AccountRef;
        kind?: 'bill_purchase';
        source?: { type: string; id?: string };
      },
    ): Promise<{ transactionId: string }>;
    post(
      client: PoolClient,
      posting: {
        kind: 'bill_purchase';
        idempotencyKey: string;
        entries: { account: AccountRef | { ownerType: 'chappi'; purpose: 'revenue'; revenueLine: 'bills_airtime' }; amountKobo: number; feeScheduleId?: string }[];
        source?: { type: string; id?: string };
      },
    ): Promise<{ transactionId: string }>;
    feeFor(db: Db, line: 'bills_airtime', baseKobo: number, at: Date): Promise<{ feeKobo: number; scheduleId: string }>;
  };
  now?: () => Date;
}

// The API's BillPurchase (packages/contracts).
export interface BillPurchase {
  id: string;
  clientPurchaseId: string;
  billerId: string;
  billerName: string;
  kind: BillKind;
  customerId: string;
  amountKobo: number;
  payWith: 'points' | 'store_payout';
  pointsUsed: number;
  status: 'successful' | 'refunded';
  token: string | null;
  reference: string;
  createdAt: string;
}

interface PurchaseRow {
  id: string;
  client_purchase_id: string | null;
  biller_id: string | null;
  provider: string;
  product_type: BillKind;
  recipient_enc: Buffer;
  amount_kobo: string;
  paid_with: string;
  client_reference: string;
  status: 'pending' | 'success' | 'failed' | 'refunded';
  points_used: number;
  token_enc: Buffer | null;
  created_at: Date;
}

const COLUMNS = `id, client_purchase_id, biller_id, provider, product_type, recipient_enc, amount_kobo, paid_with,
  client_reference, status, points_used, token_enc, created_at`;
const FORMATS: Record<Biller['customerIdFormat'], RegExp> = {
  phone: /^\+234[0-9]{10}$/,
  meter: /^[0-9]{11}$/,
  smartcard: /^[0-9]{10}$/,
};
const FLOAT: AccountRef = { ownerType: 'partner', purpose: 'partner_float' };

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

// Bills and airtime (model: Bills, flow 6). A shopper pays with points, approved with the PIN; a
// store pays from its next payout. The aggregator is asked first: points are spent and the store
// charged only for a purchase that went through, so a failure needs no refund.
export class Bills {
  private readonly now: () => Date;

  constructor(private readonly deps: BillsDependencies) {
    this.now = deps.now ?? (() => new Date());
  }

  async billers(kind?: string): Promise<{ items: Biller[] }> {
    const all = await this.deps.partner.billers();
    return { items: all.filter((b) => !kind || b.kind === kind) };
  }

  async buy(client: PoolClient, caller: Caller, body: Record<string, unknown>): Promise<{ purchase: BillPurchase; created: boolean }> {
    const { clientPurchaseId, billerId, customerId, amountKobo, payWith } = body;
    if (typeof clientPurchaseId !== 'string' || clientPurchaseId.length < 8 || clientPurchaseId.length > 64) {
      throw failure(400, 'invalid_purchase', 'A purchase needs a clientPurchaseId of 8 to 64 characters');
    }
    if (payWith !== 'points' && payWith !== 'store_payout') throw failure(400, 'invalid_payment', 'Pay with points or store_payout');
    let storeId: string | null = null;
    if (payWith === 'store_payout') {
      storeId = await this.deps.storeOf(caller);
      if (!storeId || !(await this.deps.roleAt(client, caller, storeId))) {
        throw failure(403, 'forbidden', 'Only a store can pay from its payout');
      }
    } else if (!caller.roles.includes('shopper') || caller.storeId) {
      throw failure(403, 'forbidden', 'Only a shopper pays with points');
    }
    const earlier = await client.query<PurchaseRow>(
      storeId
        ? `SELECT ${COLUMNS} FROM bills.purchases WHERE sold_by_store_id = $1 AND client_purchase_id = $2`
        : `SELECT ${COLUMNS} FROM bills.purchases WHERE buyer_user_id = $1 AND sold_by_store_id IS NULL AND client_purchase_id = $2`,
      [storeId ?? caller.id, clientPurchaseId],
    );
    if (earlier.rows[0]) return { purchase: this.view(earlier.rows[0]), created: false };
    const biller = (await this.deps.partner.billers()).find((b) => b.id === billerId);
    if (!biller) throw failure(404, 'not_found', 'No such biller');
    if (typeof customerId !== 'string' || !FORMATS[biller.customerIdFormat].test(customerId)) {
      throw failure(400, 'invalid_customer', `Enter a valid ${biller.customerIdFormat} number`);
    }
    const amount = amountKobo as number;
    if (!Number.isSafeInteger(amount) || amount < biller.minKobo || amount > biller.maxKobo || amount % 100 !== 0) {
      throw failure(400, 'invalid_amount', 'The amount is outside the biller limits or not whole naira');
    }
    const points = payWith === 'points' ? Math.ceil(amount / POINT_VALUE_KOBO) : 0;
    if (payWith === 'points') {
      // A wrong PIN counts even though this request fails, so the check runs outside it.
      await this.deps.approve(this.deps.pool, caller.id, body.approval);
      if ((await this.deps.ledger.pointsOf(client, caller.id)) < points) {
        throw failure(409, 'not_enough_points', 'Not enough points');
      }
    }
    const reference = randomUUID();
    const result = await this.deps.partner.purchase({ reference, billerId: biller.id, customerId, amountKobo: amount });
    const ok = result.status === 'success';
    const made = await client.query<PurchaseRow>(
      `INSERT INTO bills.purchases (buyer_user_id, sold_by_store_id, product_type, provider, recipient_enc, amount_kobo,
              paid_with, aggregator, client_reference, aggregator_ref, status, token_enc, client_purchase_id, biller_id,
              points_used)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING ${COLUMNS}`,
      [
        payWith === 'points' ? caller.id : null,
        storeId,
        biller.kind,
        biller.name,
        this.deps.cipher.encrypt(customerId),
        amount,
        payWith,
        this.deps.partner.name,
        reference,
        result.aggregatorRef,
        ok ? 'success' : 'failed',
        result.token ? this.deps.cipher.encrypt(result.token) : null,
        clientPurchaseId,
        biller.id,
        ok ? points : 0,
      ],
    );
    const row = made.rows[0];
    if (ok) await this.post(client, row, caller.id, storeId);
    await publishEvent(client, {
      schema: 'bills',
      aggregateType: 'bill_purchase',
      aggregateId: row.id,
      eventType: ok ? 'bill.purchased' : 'bill.failed',
      payload: { purchaseId: row.id, kind: biller.kind, amountKobo: amount, payWith, storeId, points: ok ? points : 0 },
    });
    return { purchase: this.view(row), created: true };
  }

  // Points or the store's payable pay the float; the aggregator's 1% is Chappi's revenue.
  private async post(client: PoolClient, row: PurchaseRow, buyerId: string, storeId: string | null): Promise<void> {
    const amount = Number(row.amount_kobo);
    const source = { type: 'bill_purchase', id: row.id };
    let transactionId: string;
    if (row.paid_with === 'points') {
      ({ transactionId } = await this.deps.ledger.spendPoints(client, {
        shopperId: buyerId,
        points: row.points_used,
        idempotencyKey: `bill-points:${row.id}`,
        to: FLOAT,
        kind: 'bill_purchase',
        source,
      }));
    } else {
      ({ transactionId } = await this.deps.ledger.post(client, {
        kind: 'bill_purchase',
        idempotencyKey: `bill-store:${row.id}`,
        entries: [
          { account: { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_payable' }, amountKobo: amount },
          { account: FLOAT, amountKobo: -amount },
        ],
        source,
      }));
    }
    const { feeKobo, scheduleId } = await this.deps.ledger.feeFor(client, 'bills_airtime', amount, this.now());
    if (feeKobo > 0) {
      await this.deps.ledger.post(client, {
        kind: 'bill_purchase',
        idempotencyKey: `bill-commission:${row.id}`,
        entries: [
          { account: FLOAT, amountKobo: feeKobo, feeScheduleId: scheduleId },
          { account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: 'bills_airtime' }, amountKobo: -feeKobo, feeScheduleId: scheduleId },
        ],
        source,
      });
    }
    await client.query(
      'UPDATE bills.purchases SET ledger_transaction_id = $2, chappi_commission_kobo = $3, merchant_commission_kobo = 0 WHERE id = $1',
      [row.id, transactionId, feeKobo],
    );
  }

  async list(db: Db, caller: Caller): Promise<{ items: BillPurchase[]; nextCursor: null }> {
    const storeId = caller.roles.some((r) => r.startsWith('merchant')) ? await this.deps.storeOf(caller) : null;
    const found = await db.query<PurchaseRow>(
      storeId && (await this.deps.roleAt(db, caller, storeId))
        ? `SELECT ${COLUMNS} FROM bills.purchases WHERE sold_by_store_id = $1 ORDER BY created_at DESC LIMIT 100`
        : `SELECT ${COLUMNS} FROM bills.purchases WHERE buyer_user_id = $1 AND sold_by_store_id IS NULL ORDER BY created_at DESC LIMIT 100`,
      [storeId ?? caller.id],
    );
    return { items: found.rows.map((r) => this.view(r)), nextCursor: null };
  }

  private view(row: PurchaseRow): BillPurchase {
    return {
      id: row.id,
      clientPurchaseId: row.client_purchase_id ?? row.id,
      billerId: row.biller_id ?? '',
      billerName: row.provider,
      kind: row.product_type,
      customerId: this.deps.cipher.decrypt(row.recipient_enc),
      amountKobo: Number(row.amount_kobo),
      payWith: row.paid_with === 'points' ? 'points' : 'store_payout',
      pointsUsed: row.points_used,
      status: row.status === 'success' ? 'successful' : 'refunded',
      token: row.token_enc ? this.deps.cipher.decrypt(row.token_enc) : null,
      reference: row.client_reference,
      createdAt: row.created_at.toISOString(),
    };
  }
}
