import { HttpException } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  OFFLINE_SALE_VERIFICATION_MAX_HOURS,
  SALE_PHONE_CODE_DIGITS,
  SALE_PHONE_CODE_MAX_ATTEMPTS,
  SALE_PHONE_CODE_TTL_MINUTES,
  SALE_QR_EXPIRY_MINUTES,
} from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { Caller } from '../../gateway.js';
import type { StoreRole } from '../identity/index.js';
import type { PricedLine } from '../offers/index.js';
import type { SaleCodeSender } from './codes.js';
import { SaleQrSigner, tokenHash } from './qr.js';

type Db = Pool | PoolClient;

export interface VerificationDependencies {
  pool: Pool;
  qrKey: Buffer;
  codes: SaleCodeSender;
  // The caller's role at a store (Identity).
  roleAt: (
    db: Db,
    caller: Caller,
    storeId: string,
  ) => Promise<StoreRole | null>;
  // Each line is priced from the store's own offer (Offers and stock).
  pricing: {
    priceLines(
      db: Db,
      storeId: string,
      productIds: string[],
    ): Promise<Map<string, PricedLine>>;
  };
  stores: { nameOf(storeId: string, db: Db): Promise<string | null> };
  // The account for a phone, made if new, and the phone's keyed hash (Identity).
  shoppers: {
    userForPhone(client: PoolClient, phone: string): Promise<string>;
    phoneHash(phone: string): Buffer;
  };
  now?: () => Date;
}

export type PaymentMethod = 'cash' | 'pos' | 'transfer';

export interface SaleLine {
  productId: string;
  name: string;
  quantity: number;
  unitPriceKobo: number;
  lineTotalKobo: number;
}

export interface Sale {
  id: string;
  clientSaleId: string;
  storeId: string;
  lines: SaleLine[];
  totalKobo: number;
  status: 'pending' | 'verified' | 'unverified';
  verification: 'qr' | 'phone_code' | 'payment' | 'order_handover' | null;
  qr: { token: string; expiresAt: string } | null;
  shopperId: string | null;
  // Points are posted by the Ledger from sale.verified; the sale itself records none.
  pointsEarned: number;
  brandPointsEarned: number;
  pointsRedeemed: number;
  redeemedKobo: number;
  amountDueKobo: number;
  recordedAt: string;
  paymentMethod: PaymentMethod | null;
  paymentConfirmed: boolean;
}

interface SaleRow {
  id: string;
  client_sale_id: string | null;
  store_id: string;
  cashier_user_id: string;
  customer_user_id: string | null;
  method: string | null;
  status: string;
  total_kobo: string;
  offline: boolean;
  created_on_device_at: Date;
  verified_at: Date | null;
  payment_method: PaymentMethod | null;
  payment_confirmed: boolean;
}

interface LineRow {
  product_id: string;
  offer_id: string | null;
  name: string | null;
  gtin: string | null;
  quantity: number;
  unit_price_kobo: string;
  line_total_kobo: string;
  campaign_eligible: boolean;
}

interface QrRow {
  id: string;
  sale_id: string;
  expires_at: Date;
  claimed_at: Date | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PHONE = /^\+234[0-9]{10}$/;
const CODE = new RegExp(`^[0-9]{${SALE_PHONE_CODE_DIGITS}}$`);
const PAYMENT_METHODS = new Set(['cash', 'pos', 'transfer']);
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const MAX_LINES = 200;
const MAX_QUANTITY = 999;
const SALE_COLUMNS = `id, client_sale_id, store_id, cashier_user_id, customer_user_id, method, status, total_kobo,
  offline, created_on_device_at, verified_at, payment_method, payment_confirmed`;
const METHOD_VIEW: Record<string, Sale['verification']> = {
  sale_qr: 'qr',
  phone_code: 'phone_code',
  payment: 'payment',
  order_handover: 'order_handover',
};

export function failure(
  status: number,
  error: string,
  message: string,
): HttpException {
  return new HttpException({ error, message }, status);
}

function maskPhone(phone: string): string {
  return `${phone.slice(0, 7)}****${phone.slice(-3)}`;
}

// Sales and their proof (model: Verification). A sale is verified only by a QR the signed-in
// shopper claims, a code the shopper reads back, or a confirmed payment; the database refuses
// any other way (migration 0026). How the shopper pays never decides verification.
export class VerificationService {
  private readonly signer: SaleQrSigner;
  private readonly now: () => Date;

  constructor(private readonly deps: VerificationDependencies) {
    this.signer = new SaleQrSigner(deps.qrKey);
    this.now = deps.now ?? (() => new Date());
  }

  // Records a sale from the till with its lines priced from the store's offers. The till's own
  // sale ID makes a resend the same sale. An offline sale gets no QR; when the customer's phone
  // came with it, a code goes to the shopper now, good until 24 hours after the sale.
  async createSale(
    client: PoolClient,
    caller: Caller,
    storeId: string,
    body: Record<string, unknown>,
  ): Promise<{ sale: Sale; created: boolean }> {
    const shop = await this.staffOf(client, caller, storeId);
    const { clientSaleId, lines, paymentMethod, recordedAt, customerPhone } =
      body;
    if (
      typeof clientSaleId !== 'string' ||
      clientSaleId.length < 8 ||
      clientSaleId.length > 64 ||
      !Array.isArray(lines) ||
      lines.length === 0 ||
      lines.length > MAX_LINES ||
      lines.some(
        (l: Record<string, unknown> | null) =>
          typeof l?.productId !== 'string' ||
          !Number.isSafeInteger(l.quantity) ||
          (l.quantity as number) < 1 ||
          (l.quantity as number) > MAX_QUANTITY,
      ) ||
      (paymentMethod !== undefined &&
        paymentMethod !== null &&
        !PAYMENT_METHODS.has(paymentMethod as string))
    ) {
      throw failure(
        400,
        'invalid_sale',
        'A sale needs a clientSaleId of 8 to 64 characters and 1 to 200 lines',
      );
    }
    if (
      customerPhone !== undefined &&
      (typeof customerPhone !== 'string' || !PHONE.test(customerPhone))
    ) {
      throw failure(
        400,
        'invalid_phone',
        'Give the phone as +234 and 10 digits',
      );
    }
    const earlier = await this.byClientId(client, storeId, clientSaleId);
    if (earlier)
      return {
        sale: await this.view(client, earlier, 'store'),
        created: false,
      };

    const now = this.now();
    let soldAt = now;
    if (recordedAt !== undefined) {
      soldAt = new Date(typeof recordedAt === 'string' ? recordedAt : NaN);
      if (
        Number.isNaN(soldAt.getTime()) ||
        soldAt.getTime() > now.getTime() + 5 * MINUTE_MS
      ) {
        throw failure(
          400,
          'invalid_sale',
          'recordedAt is when the sale happened, not in the future',
        );
      }
      if (
        now.getTime() - soldAt.getTime() >
        OFFLINE_SALE_VERIFICATION_MAX_HOURS * HOUR_MS
      ) {
        throw failure(
          400,
          'too_old',
          `A sale can be verified only within ${OFFLINE_SALE_VERIFICATION_MAX_HOURS} hours`,
        );
      }
    }
    const offline = recordedAt !== undefined;
    const wanted = lines as { productId: string; quantity: number }[];
    const priced = await this.deps.pricing.priceLines(
      client,
      storeId,
      wanted.map((l) => l.productId),
    );
    const missing = wanted.find((l) => !priced.has(l.productId));
    if (missing)
      throw failure(
        400,
        'not_stocked',
        `The shop has no price for product ${missing.productId}`,
      );
    const total = wanted.reduce(
      (sum, l) =>
        sum + l.quantity * (priced.get(l.productId) as PricedLine).priceKobo,
      0,
    );

    const made = await client.query<SaleRow>(
      `INSERT INTO verification.sales (id, client_sale_id, store_id, cashier_user_id, channel, total_kobo, offline,
              created_on_device_at, payment_method, customer_phone_hash)
       VALUES (platform.uuid_v7(), $1, $2, $3, 'in_store', $4, $5, $6, $7, $8)
       ON CONFLICT (store_id, client_sale_id) DO NOTHING
       RETURNING ${SALE_COLUMNS}`,
      [
        clientSaleId,
        storeId,
        caller.id,
        total,
        offline,
        soldAt,
        paymentMethod ?? null,
        customerPhone
          ? this.deps.shoppers.phoneHash(customerPhone as string)
          : null,
      ],
    );
    const sale = made.rows[0];
    if (!sale) {
      const raced = await this.byClientId(client, storeId, clientSaleId);
      return {
        sale: await this.view(client, raced as SaleRow, 'store'),
        created: false,
      };
    }
    for (const [index, line] of wanted.entries()) {
      const offer = priced.get(line.productId) as PricedLine;
      await client.query(
        `INSERT INTO verification.sale_lines (sale_id, line_no, offer_id, product_id, gtin, name, quantity, unit_price_kobo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          sale.id,
          index + 1,
          offer.offerId,
          offer.productId,
          offer.gtin,
          offer.name,
          line.quantity,
          offer.priceKobo,
        ],
      );
    }
    await publishEvent(client, {
      schema: 'verification',
      aggregateType: 'sale',
      aggregateId: sale.id,
      eventType: 'sale.created',
      payload: {
        saleId: sale.id,
        storeId,
        cashierUserId: caller.id,
        totalKobo: total,
        offline,
      },
    });
    if (!offline) {
      const expiresAt =
        Math.floor(now.getTime() / 1000) + SALE_QR_EXPIRY_MINUTES * 60;
      const qrId = randomUUID();
      await client.query(
        `INSERT INTO verification.sale_qr (id, sale_id, token_hash, issued_at, expires_at)
         VALUES ($1, $2, $3, $4, to_timestamp($5))`,
        [
          qrId,
          sale.id,
          tokenHash(this.signer.token(qrId, sale.id, expiresAt)),
          now,
          expiresAt,
        ],
      );
    } else if (customerPhone) {
      await this.issueCode(client, sale, customerPhone as string, shop);
    }
    return { sale: await this.view(client, sale, 'store'), created: true };
  }

  // The shopper scans the sale QR. Signature, expiry and claim are checked; the sale is tied to
  // the signed-in shopper and verified.
  async claim(
    client: PoolClient,
    caller: Caller,
    body: Record<string, unknown>,
  ): Promise<Sale> {
    if (body.payWithPoints === true) {
      throw failure(
        400,
        'points_payment_unavailable',
        'Paying with points is not open yet; claim the sale to earn points',
      );
    }
    const parsed = this.signer.parse(body.token);
    if (!parsed)
      throw failure(400, 'invalid_qr', 'This is not a Chappi sale QR');
    const found = await client.query<QrRow>(
      'SELECT id, sale_id, expires_at, claimed_at FROM verification.sale_qr WHERE id = $1 FOR UPDATE',
      [parsed.qrId],
    );
    const qr = found.rows[0];
    if (
      !qr ||
      !this.signer.matches(parsed, qr.sale_id) ||
      parsed.expiresAt * 1000 !== qr.expires_at.getTime()
    ) {
      throw failure(400, 'invalid_qr', 'This is not a Chappi sale QR');
    }
    if (qr.claimed_at)
      throw failure(
        409,
        'already_claimed',
        'This sale has already been claimed',
      );
    const now = this.now();
    if (now.getTime() > qr.expires_at.getTime()) {
      throw failure(
        410,
        'qr_expired',
        'This QR has expired; ask the cashier to send a code instead',
      );
    }
    const sale = await this.lockOpen(client, qr.sale_id);
    await client.query(
      'UPDATE verification.sale_qr SET claimed_by_user_id = $2, claimed_at = $3 WHERE id = $1',
      [qr.id, caller.id, now],
    );
    return this.view(
      client,
      await this.verify(client, sale, 'sale_qr', caller.id, now),
      'shopper',
    );
  }

  // The cashier enters the number of a shopper without the app; a code goes to that phone. A new
  // code ends the one before.
  async sendPhoneCode(
    client: PoolClient,
    caller: Caller,
    saleId: string,
    body: Record<string, unknown>,
  ): Promise<{ sentTo: string; expiresAt: string }> {
    const sale = await this.saleForStaff(client, caller, saleId);
    if (sale.status !== 'open')
      throw failure(
        409,
        'not_pending',
        'This sale is no longer waiting for proof',
      );
    const phone = body.phone;
    if (typeof phone !== 'string' || !PHONE.test(phone)) {
      throw failure(
        400,
        'invalid_phone',
        'Give the phone as +234 and 10 digits',
      );
    }
    const shop =
      (await this.deps.stores.nameOf(sale.store_id, client)) ?? 'the shop';
    await client.query(
      'UPDATE verification.sales SET customer_phone_hash = $2 WHERE id = $1',
      [sale.id, this.deps.shoppers.phoneHash(phone)],
    );
    return this.issueCode(client, sale, phone, shop);
  }

  // The cashier types the code the shopper reads back. A wrong code counts against the code
  // even though the request fails, so it is counted outside the request's transaction.
  async confirmPhoneCode(
    client: PoolClient,
    caller: Caller,
    saleId: string,
    body: Record<string, unknown>,
  ): Promise<Sale> {
    const staffSale = await this.saleForStaff(client, caller, saleId);
    const sale = await this.lockOpen(client, staffSale.id);
    const found = await client.query<{
      id: string;
      code_hash: Buffer;
      user_id: string;
      expires_at: Date;
      attempts: number;
    }>(
      `SELECT id, code_hash, user_id, expires_at, attempts FROM verification.phone_code_attempts
       WHERE sale_id = $1 AND confirmed_at IS NULL AND attempts < $2 ORDER BY sent_at DESC LIMIT 1`,
      [sale.id, SALE_PHONE_CODE_MAX_ATTEMPTS],
    );
    const attempt = found.rows[0];
    const now = this.now();
    if (!attempt || now.getTime() > attempt.expires_at.getTime()) {
      throw failure(400, 'code_expired', 'Send the shopper a new code');
    }
    const code = body.code;
    if (
      typeof code !== 'string' ||
      !CODE.test(code) ||
      !this.signer.codeHash(sale.id, code).equals(attempt.code_hash)
    ) {
      await this.deps.pool.query(
        'UPDATE verification.phone_code_attempts SET attempts = attempts + 1 WHERE id = $1',
        [attempt.id],
      );
      throw failure(400, 'wrong_code', 'That code is not right');
    }
    await client.query(
      'UPDATE verification.phone_code_attempts SET confirmed_at = $2 WHERE id = $1',
      [attempt.id, now],
    );
    return this.view(
      client,
      await this.verify(client, sale, 'phone_code', attempt.user_id, now),
      'store',
    );
  }

  // A pickup order handed over with the shopper's code becomes a verified online sale (Orders,
  // T19). The order's own ID makes a repeat the same sale; the lines keep the prices ordered.
  async recordOrderSale(
    client: PoolClient,
    order: {
      orderId: string;
      storeId: string;
      shopperId: string;
      staffUserId: string;
      lines: { offerId: string; productId: string; name: string; quantity: number; unitPriceKobo: number }[];
    },
  ): Promise<Sale> {
    const clientSaleId = `order-${order.orderId}`;
    const earlier = await this.byClientId(client, order.storeId, clientSaleId);
    if (earlier) return this.view(client, earlier, 'system');
    const total = order.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceKobo, 0);
    const now = this.now();
    const made = await client.query<SaleRow>(
      `INSERT INTO verification.sales (id, client_sale_id, store_id, cashier_user_id, channel, total_kobo, offline,
              created_on_device_at, order_id, payment_confirmed, payment_source)
       VALUES (platform.uuid_v7(), $1, $2, $3, 'online', $4, false, $5, $6, true, 'order')
       RETURNING ${SALE_COLUMNS}`,
      [clientSaleId, order.storeId, order.staffUserId, total, now, order.orderId],
    );
    const sale = made.rows[0];
    const priced = await this.deps.pricing.priceLines(
      client,
      order.storeId,
      order.lines.map((l) => l.productId),
    );
    for (const [index, line] of order.lines.entries()) {
      await client.query(
        `INSERT INTO verification.sale_lines (sale_id, line_no, offer_id, product_id, gtin, name, quantity, unit_price_kobo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          sale.id,
          index + 1,
          line.offerId,
          line.productId,
          priced.get(line.productId)?.gtin ?? null,
          line.name,
          line.quantity,
          line.unitPriceKobo,
        ],
      );
    }
    await publishEvent(client, {
      schema: 'verification',
      aggregateType: 'sale',
      aggregateId: sale.id,
      eventType: 'sale.created',
      payload: { saleId: sale.id, storeId: order.storeId, cashierUserId: order.staffUserId, totalKobo: total, offline: false },
    });
    return this.view(
      client,
      await this.verify(client, sale, 'order_handover', order.shopperId, now),
      'system',
    );
  }

  // A store's first verified sale, and its verified sales since a time (field follow-ups).
  async salesSummary(db: Db, storeId: string, since: Date): Promise<{ firstAt: Date | null; firstKobo: number | null; count: number; sinceCount: number }> {
    const found = await db.query<{ first_at: Date | null; first_kobo: string | null; n: string; since_n: string }>(
      `SELECT min(verified_at) AS first_at,
              (SELECT total_kobo FROM verification.sales WHERE store_id = $1 AND status = 'verified' ORDER BY verified_at LIMIT 1) AS first_kobo,
              count(*) AS n, count(*) FILTER (WHERE verified_at >= $2) AS since_n
       FROM verification.sales WHERE store_id = $1 AND status = 'verified'`,
      [storeId, since],
    );
    const r = found.rows[0];
    return { firstAt: r.first_at, firstKobo: r.first_kobo === null ? null : Number(r.first_kobo), count: Number(r.n), sinceCount: Number(r.since_n) };
  }

  // How many of the last N weeks had at least one verified sale at the store.
  async weeksWithSales(db: Db, storeId: string, weeks: number, at: Date): Promise<number> {
    const found = await db.query<{ n: string }>(
      `SELECT count(DISTINCT floor(extract(epoch FROM ($3::timestamptz - verified_at)) / 604800)) AS n FROM verification.sales
       WHERE store_id = $1 AND status = 'verified' AND verified_at > $3::timestamptz - ($2::int * interval '7 days') AND verified_at <= $3`,
      [storeId, weeks, at],
    );
    return Number(found.rows[0].n);
  }

  // Verified units of a product a store has sold since a time (distributor sell-through).
  async unitsSold(db: Db, storeId: string, productId: string, since: Date): Promise<number> {
    const found = await db.query<{ units: string }>(
      `SELECT coalesce(sum(l.quantity), 0) AS units FROM verification.sale_lines l JOIN verification.sales s ON s.id = l.sale_id
       WHERE s.store_id = $1 AND l.product_id = $2 AND s.status = 'verified' AND s.verified_at >= $3`,
      [storeId, productId, since],
    );
    return Number(found.rows[0].units);
  }

  // The products and units on a sale, for campaign rewards.
  async saleLines(db: Db, saleId: string): Promise<{ productId: string; quantity: number; campaignEligible: boolean }[]> {
    return (await this.lines(db, saleId)).map((l) => ({
      productId: l.product_id,
      quantity: l.quantity,
      campaignEligible: l.campaign_eligible,
    }));
  }

  // How a store's day is going, for support: its last verified sale and today's count.
  async storeActivity(db: Db, storeId: string): Promise<{ lastSaleAt: string | null; salesToday: number }> {
    const found = await db.query<{ last: Date | null; today: string }>(
      `SELECT max(verified_at) AS last,
              count(*) FILTER (WHERE platform.lagos_date(verified_at) = platform.lagos_date(now())) AS today
       FROM verification.sales WHERE store_id = $1 AND status = 'verified'`,
      [storeId],
    );
    return { lastSaleAt: found.rows[0]?.last?.toISOString() ?? null, salesToday: Number(found.rows[0]?.today ?? 0) };
  }

  // Payments (T11) reports a terminal result or a matched transfer for the sale. It never
  // changes whether the sale is verified.
  async confirmPayment(
    client: PoolClient,
    saleId: string,
    source: 'terminal' | 'transfer',
  ): Promise<Sale> {
    const found = await client.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE id = $1 FOR UPDATE`,
      [saleId],
    );
    const sale = found.rows[0];
    if (!sale) throw failure(404, 'not_found', 'No such sale');
    if (sale.payment_confirmed) return this.view(client, sale, 'system');
    const updated = await client.query<SaleRow>(
      `UPDATE verification.sales SET payment_confirmed = true, payment_source = $2 WHERE id = $1 RETURNING ${SALE_COLUMNS}`,
      [saleId, source],
    );
    await publishEvent(client, {
      schema: 'verification',
      aggregateType: 'sale',
      aggregateId: saleId,
      eventType: 'sale.payment_confirmed',
      payload: { saleId, storeId: sale.store_id, source },
    });
    return this.view(client, updated.rows[0], 'system');
  }

  // Payments (T11) knows who paid, from a linked payment, and the sale has no other proof yet.
  async verifyByPayment(
    client: PoolClient,
    saleId: string,
    shopperUserId: string,
  ): Promise<Sale> {
    const sale = await this.lockOpen(client, saleId);
    if (!sale.payment_confirmed) {
      throw failure(
        409,
        'payment_not_confirmed',
        'No confirmed payment for this sale',
      );
    }
    return this.view(
      client,
      await this.verify(client, sale, 'payment', shopperUserId, this.now()),
      'system',
    );
  }

  // A verified sale is undone (goods returned, a refund): it shows as unverified and its rewards
  // come off. Refunds call this; no route of its own.
  async reverseSale(client: PoolClient, saleId: string, reason: string): Promise<Sale> {
    if (!reason.trim()) throw failure(400, 'reason_required', 'Say why the sale is reversed');
    const found = await client.query<SaleRow>(`SELECT ${SALE_COLUMNS} FROM verification.sales WHERE id = $1 FOR UPDATE`, [saleId]);
    const sale = found.rows[0];
    if (!sale) throw failure(404, 'not_found', 'No such sale');
    if (sale.status !== 'verified') throw failure(409, 'not_verified', 'Only a verified sale can be reversed');
    const updated = await client.query<SaleRow>(
      `UPDATE verification.sales SET status = 'reversed', reversed_at = now(), reversal_reason = $2
       WHERE id = $1 RETURNING ${SALE_COLUMNS}`,
      [saleId, reason.trim()],
    );
    await publishEvent(client, {
      schema: 'verification',
      aggregateType: 'sale',
      aggregateId: saleId,
      eventType: 'sale.reversed',
      payload: { saleId, storeId: sale.store_id, shopperId: sale.customer_user_id, reason: reason.trim() },
    });
    return this.view(client, updated.rows[0], 'system');
  }

  // Offline sales not confirmed within 24 hours of the sale end unverified. Run by a scheduled
  // worker; returns the sales it ended.
  async expireOffline(client: PoolClient): Promise<string[]> {
    const cutoff = new Date(
      this.now().getTime() - OFFLINE_SALE_VERIFICATION_MAX_HOURS * HOUR_MS,
    );
    const ended = await client.query<{ id: string; store_id: string }>(
      `UPDATE verification.sales SET status = 'unverified'
       WHERE id IN (SELECT id FROM verification.sales WHERE status = 'open' AND offline AND created_on_device_at < $1
                    FOR UPDATE SKIP LOCKED)
       RETURNING id, store_id`,
      [cutoff],
    );
    for (const row of ended.rows) {
      await publishEvent(client, {
        schema: 'verification',
        aggregateType: 'sale',
        aggregateId: row.id,
        eventType: 'sale.unverified',
        payload: {
          saleId: row.id,
          storeId: row.store_id,
          reason: 'not_confirmed_in_time',
        },
      });
    }
    return ended.rows.map((r) => r.id);
  }

  // A sale for its store's staff (with its QR while it can still be claimed) or its shopper.
  async sale(caller: Caller, saleId: string): Promise<Sale> {
    if (!UUID.test(saleId)) throw failure(404, 'not_found', 'No such sale');
    const found = await this.deps.pool.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE id = $1`,
      [saleId],
    );
    const sale = found.rows[0];
    if (sale && sale.customer_user_id === caller.id)
      return this.view(this.deps.pool, sale, 'shopper');
    if (sale && (await this.deps.roleAt(this.deps.pool, caller, sale.store_id)))
      return this.view(this.deps.pool, sale, 'store');
    throw failure(404, 'not_found', 'No such sale');
  }

  async listForStore(
    caller: Caller,
    storeId: string,
    query: { cursor?: string; limit?: number },
  ) {
    await this.staffOf(this.deps.pool, caller, storeId);
    const limit = Math.min(100, Math.max(1, query.limit ?? 50));
    const start = Math.max(0, Number(query.cursor ?? '0') || 0);
    const rows = await this.deps.pool.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE store_id = $1
       ORDER BY created_at DESC, id DESC OFFSET $2 LIMIT $3`,
      [storeId, start, limit + 1],
    );
    const items: Sale[] = [];
    for (const row of rows.rows.slice(0, limit))
      items.push(await this.view(this.deps.pool, row, 'store'));
    return {
      items,
      nextCursor: rows.rows.length > limit ? String(start + limit) : null,
    };
  }

  private async staffOf(
    db: Db,
    caller: Caller,
    storeId: string,
  ): Promise<string> {
    const name = UUID.test(storeId)
      ? await this.deps.stores.nameOf(storeId, db)
      : null;
    if (name === null) throw failure(404, 'not_found', 'No such store');
    if (!(await this.deps.roleAt(db, caller, storeId)))
      throw failure(403, 'not_your_store', 'You do not work at this shop');
    return name;
  }

  private async saleForStaff(
    client: PoolClient,
    caller: Caller,
    saleId: string,
  ): Promise<SaleRow> {
    if (!UUID.test(saleId)) throw failure(404, 'not_found', 'No such sale');
    const found = await client.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE id = $1`,
      [saleId],
    );
    const sale = found.rows[0];
    if (!sale || !(await this.deps.roleAt(client, caller, sale.store_id)))
      throw failure(404, 'not_found', 'No such sale');
    return sale;
  }

  private async lockOpen(client: PoolClient, saleId: string): Promise<SaleRow> {
    const found = await client.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE id = $1 FOR UPDATE`,
      [saleId],
    );
    const sale = found.rows[0];
    if (!sale) throw failure(404, 'not_found', 'No such sale');
    if (sale.status !== 'open')
      throw failure(
        409,
        'not_pending',
        'This sale is no longer waiting for proof',
      );
    return sale;
  }

  private async byClientId(
    db: Db,
    storeId: string,
    clientSaleId: string,
  ): Promise<SaleRow | undefined> {
    const found = await db.query<SaleRow>(
      `SELECT ${SALE_COLUMNS} FROM verification.sales WHERE store_id = $1 AND client_sale_id = $2`,
      [storeId, clientSaleId],
    );
    return found.rows[0];
  }

  private async issueCode(
    client: PoolClient,
    sale: SaleRow,
    phone: string,
    shop: string,
  ): Promise<{ sentTo: string; expiresAt: string }> {
    const userId = await this.deps.shoppers.userForPhone(client, phone);
    const now = this.now();
    const expiresAt = sale.offline
      ? new Date(
          sale.created_on_device_at.getTime() +
            OFFLINE_SALE_VERIFICATION_MAX_HOURS * HOUR_MS,
        )
      : new Date(now.getTime() + SALE_PHONE_CODE_TTL_MINUTES * MINUTE_MS);
    const code = String(randomInt(0, 10 ** SALE_PHONE_CODE_DIGITS)).padStart(
      SALE_PHONE_CODE_DIGITS,
      '0',
    );
    await client.query(
      `UPDATE verification.phone_code_attempts SET attempts = $2
       WHERE sale_id = $1 AND confirmed_at IS NULL AND attempts < $2`,
      [sale.id, SALE_PHONE_CODE_MAX_ATTEMPTS],
    );
    await client.query(
      `INSERT INTO verification.phone_code_attempts (sale_id, phone_hash, sent_at, expires_at, code_hash, user_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        sale.id,
        this.deps.shoppers.phoneHash(phone),
        now,
        expiresAt,
        this.signer.codeHash(sale.id, code),
        userId,
      ],
    );
    try {
      await this.deps.codes.send(phone, code, { shop });
    } catch {
      throw failure(
        503,
        'code_not_sent',
        'The code could not be sent; try again',
      );
    }
    return { sentTo: maskPhone(phone), expiresAt: expiresAt.toISOString() };
  }

  private async verify(
    client: PoolClient,
    sale: SaleRow,
    method: 'sale_qr' | 'phone_code' | 'payment' | 'order_handover',
    shopperId: string,
    at: Date,
  ): Promise<SaleRow> {
    const updated = await client.query<SaleRow>(
      `UPDATE verification.sales SET status = 'verified', method = $2, customer_user_id = $3, verified_at = $4
       WHERE id = $1 RETURNING ${SALE_COLUMNS}`,
      [sale.id, method, shopperId, at],
    );
    const row = updated.rows[0];
    const lines = await this.lines(client, sale.id);
    await publishEvent(client, {
      schema: 'verification',
      aggregateType: 'sale',
      aggregateId: sale.id,
      eventType: 'sale.verified',
      payload: {
        saleId: sale.id,
        storeId: sale.store_id,
        shopperId,
        method,
        totalKobo: Number(row.total_kobo),
        offline: row.offline,
        paymentConfirmed: row.payment_confirmed,
        soldAt: row.created_on_device_at.toISOString(),
        verifiedAt: at.toISOString(),
        lines: lines.map((l) => ({
          productId: l.product_id,
          offerId: l.offer_id,
          gtin: l.gtin,
          quantity: l.quantity,
          unitPriceKobo: Number(l.unit_price_kobo),
          campaignEligible: l.campaign_eligible,
        })),
      },
    });
    return row;
  }

  private async lines(db: Db, saleId: string): Promise<LineRow[]> {
    const found = await db.query<LineRow>(
      `SELECT product_id, offer_id, name, gtin, quantity, unit_price_kobo, line_total_kobo, campaign_eligible
       FROM verification.sale_lines WHERE sale_id = $1 ORDER BY line_no`,
      [saleId],
    );
    return found.rows;
  }

  private async view(
    db: Db,
    row: SaleRow,
    viewer: 'store' | 'shopper' | 'system',
  ): Promise<Sale> {
    const lines = await this.lines(db, row.id);
    let qr: Sale['qr'] = null;
    if (viewer === 'store' && row.status === 'open') {
      const found = await db.query<QrRow>(
        'SELECT id, sale_id, expires_at, claimed_at FROM verification.sale_qr WHERE sale_id = $1',
        [row.id],
      );
      const live = found.rows[0];
      if (
        live &&
        !live.claimed_at &&
        live.expires_at.getTime() > this.now().getTime()
      ) {
        const expiresAt = Math.floor(live.expires_at.getTime() / 1000);
        qr = {
          token: this.signer.token(live.id, row.id, expiresAt),
          expiresAt: live.expires_at.toISOString(),
        };
      }
    }
    const total = Number(row.total_kobo);
    return {
      id: row.id,
      clientSaleId: row.client_sale_id ?? row.id,
      storeId: row.store_id,
      lines: lines.map((l) => ({
        productId: l.product_id,
        name: l.name ?? '',
        quantity: l.quantity,
        unitPriceKobo: Number(l.unit_price_kobo),
        lineTotalKobo: Number(l.line_total_kobo),
      })),
      totalKobo: total,
      // A reversal (refunds, a later task) shows as unverified to the apps.
      status:
        row.status === 'open'
          ? 'pending'
          : row.status === 'verified'
            ? 'verified'
            : 'unverified',
      verification: row.method ? METHOD_VIEW[row.method] : null,
      qr,
      shopperId: row.customer_user_id,
      pointsEarned: 0,
      brandPointsEarned: 0,
      pointsRedeemed: 0,
      redeemedKobo: 0,
      amountDueKobo: total,
      recordedAt: row.created_on_device_at.toISOString(),
      paymentMethod: row.payment_method,
      paymentConfirmed: row.payment_confirmed,
    };
  }
}
