import type { Pool, PoolClient } from 'pg';
import { MERCHANT_MONTHLY_FEE_CAP_BPS, POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import { Accounts, type AccountRef, type RevenueLine } from './accounts.js';
import { merchantMonth, recordMerchantSales, splitAtCap, type MerchantMonth } from './cap.js';
import { feeFor, feeSchedule, syncFeeSchedules, type FeeSchedule, type Price } from './fees.js';
import {
  addLot,
  issueAccounts,
  pointsOf,
  pointsOutstanding,
  takePoints,
  wholePoints,
  type Funder,
  type SpentLot,
} from './points.js';

export type TransactionKind =
  | 'sale_rewards'
  | 'campaign_reward'
  | 'verified_buyer_fee'
  | 'fee'
  | 'collection'
  | 'payout'
  | 'redemption'
  | 'bill_purchase'
  | 'routing_fee'
  | 'wallet_funding'
  | 'wallet_refund'
  | 'bonus_release'
  | 'clawback'
  | 'credit_repayment'
  | 'credit_referral'
  | 'points_expiry'
  | 'migration'
  | 'adjustment'
  | 'check_in'
  | 'order_settlement'
  | 'order_refund';

// Positive kobo is a debit, negative a credit. Every posting sums to zero.
export interface Entry {
  account: AccountRef;
  amountKobo: number;
  feeScheduleId?: string;
}

export interface Posting {
  kind: TransactionKind;
  idempotencyKey: string;
  entries: Entry[];
  source?: { type: string; id?: string; eventId?: string };
  memo?: string;
  occurredAt?: Date;
}

export interface Posted {
  transactionId: string;
  replayed: boolean;
}

export interface MerchantFee extends Posted {
  feeKobo: number;
  chargedKobo: number;
  rebatedKobo: number;
  scheduleVersion: number;
}

export interface PointsSpent extends Posted {
  lots: SpentLot[];
}

export interface PointsGapCheck {
  checkId: string;
  outstandingKobo: number;
  fundedCashKobo: number;
  gapKobo: number;
}

export interface LedgerEntry {
  transactionId: string;
  kind: string;
  accountId: string;
  amountKobo: number;
  feeScheduleId: string | null;
  postedAt: string;
}

const kobo = (value: string | number): number => {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) throw new Error(`Ledger amount ${value} is beyond safe whole kobo`);
  return amount;
};

const signature = (rows: { account: string; amount: number }[]) =>
  rows
    .map((row) => `${row.account}:${row.amount}`)
    .sort()
    .join(',');

// The only module that changes balances (rule 14). Callers pass their own database
// transaction, so a posting commits or rolls back with the change that caused it.
const ISSUE_KIND: Record<Funder['type'], TransactionKind> = {
  merchant: 'sale_rewards',
  brand: 'campaign_reward',
  chappi_launch: 'migration',
  chappi_engagement: 'check_in',
};

export interface PointsActivity {
  id: string;
  points: number;
  kind: string;
  description: string;
  storeId: string | null;
  at: string;
}

const ACTIVITY: Record<string, string> = {
  sale_rewards: 'Points earned on a purchase',
  campaign_reward: 'Bonus points from a brand offer',
  migration: 'Points moved from the old Chappi app',
  redemption: 'Points spent at a shop',
  bill_purchase: 'Points spent on bills or airtime',
  points_expiry: 'Points expired',
  reversal: 'A purchase was reversed',
  clawback: 'Unspent points taken back from a reversed purchase',
  adjustment: 'Points adjusted by Chappi',
  check_in: 'Daily check-in',
};

export class LedgerService {
  protected readonly accounts = new Accounts();

  private validate(posting: Posting): void {
    if (!posting.idempotencyKey || posting.idempotencyKey.length > 200) {
      throw new Error('A posting needs an idempotency key of up to 200 characters');
    }
    if (posting.entries.length < 2) throw new Error('A posting needs at least two entries');
    let total = 0;
    for (const entry of posting.entries) {
      if (!Number.isSafeInteger(entry.amountKobo) || entry.amountKobo === 0) {
        throw new Error(`Entry amounts are whole kobo and never zero, not ${entry.amountKobo}`);
      }
      total += entry.amountKobo;
    }
    if (total !== 0) throw new Error(`The posting is unbalanced by ${total} kobo`);
  }

  async post(client: PoolClient, posting: Posting): Promise<Posted> {
    this.validate(posting);
    const resolved = [];
    for (const entry of posting.entries) {
      resolved.push({ ...entry, accountId: await this.accounts.idOf(client, entry.account) });
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO ledger.transactions (kind, idempotency_key, source_type, source_id, source_event_id, memo, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [
        posting.kind,
        posting.idempotencyKey,
        posting.source?.type ?? null,
        posting.source?.id ?? null,
        posting.source?.eventId ?? null,
        posting.memo ?? null,
        posting.occurredAt ?? new Date(),
      ],
    );
    const transactionId = inserted.rows[0]?.id;
    if (!transactionId) {
      return this.replay(client, posting.idempotencyKey, posting.kind, resolved.map((e) => ({ account: e.accountId, amount: e.amountKobo })));
    }
    for (const entry of resolved) {
      await client.query(
        `INSERT INTO ledger.entries (transaction_id, account_id, amount_kobo, fee_schedule_id) VALUES ($1, $2, $3, $4)`,
        [transactionId, entry.accountId, entry.amountKobo, entry.feeScheduleId ?? null],
      );
    }
    await this.announce(client, transactionId, posting.kind, posting.source);
    return { transactionId, replayed: false };
  }

  // A repeated key returns the first posting, unless it was used for something different.
  private async replay(
    client: PoolClient,
    key: string,
    kind: string,
    wanted: { account: string; amount: number }[],
  ): Promise<Posted> {
    const existing = await client.query<{ id: string; kind: string }>(
      'SELECT id, kind FROM ledger.transactions WHERE idempotency_key = $1',
      [key],
    );
    const transaction = existing.rows[0];
    const entries = await client.query<{ account_id: string; amount_kobo: string }>(
      'SELECT account_id, amount_kobo FROM ledger.entries WHERE transaction_id = $1',
      [transaction.id],
    );
    const had = entries.rows.map((row) => ({ account: row.account_id, amount: kobo(row.amount_kobo) }));
    if (transaction.kind !== kind || signature(had) !== signature(wanted)) {
      throw new Error(`Idempotency key ${key} was already used for a different posting`);
    }
    return { transactionId: transaction.id, replayed: true };
  }

  private announce(
    client: PoolClient,
    transactionId: string,
    kind: string,
    source: Posting['source'],
  ): Promise<string> {
    return publishEvent(client, {
      schema: 'ledger',
      aggregateType: 'transaction',
      aggregateId: transactionId,
      eventType: 'ledger.transaction_posted',
      payload: { transactionId, kind, sourceType: source?.type ?? null, sourceId: source?.id ?? null },
    });
  }

  // Undoes a transaction with its mirror image, once (rule 3). The database proves the mirror.
  async reverse(
    client: PoolClient,
    request: { transactionId: string; reason: string; idempotencyKey: string },
  ): Promise<Posted> {
    if (!request.reason.trim()) throw new Error('A reversal needs a reason');
    const original = await client.query<{ id: string; kind: string; reversed_by: string | null }>(
      `SELECT t.id, t.kind, r.id AS reversed_by FROM ledger.transactions t
       LEFT JOIN ledger.transactions r ON r.reverses_id = t.id
       WHERE t.id = $1`,
      [request.transactionId],
    );
    const row = original.rows[0];
    if (!row) throw new Error(`No ledger transaction ${request.transactionId}`);
    if (row.reversed_by) {
      const same = await client.query('SELECT 1 FROM ledger.transactions WHERE id = $1 AND idempotency_key = $2', [
        row.reversed_by,
        request.idempotencyKey,
      ]);
      if (same.rowCount) return { transactionId: row.reversed_by, replayed: true };
      throw new Error(`Transaction ${request.transactionId} is already reversed`);
    }
    const reversal = await client.query<{ id: string }>(
      `INSERT INTO ledger.transactions (kind, idempotency_key, source_type, source_id, reverses_id, memo, occurred_at)
       VALUES ('reversal', $1, 'ledger_transaction', $2, $2, $3, now()) RETURNING id`,
      [request.idempotencyKey, request.transactionId, request.reason.trim()],
    );
    const transactionId = reversal.rows[0].id;
    await client.query(
      `INSERT INTO ledger.entries (transaction_id, account_id, amount_kobo, fee_schedule_id)
       SELECT $1, account_id, -amount_kobo, fee_schedule_id FROM ledger.entries WHERE transaction_id = $2`,
      [transactionId, request.transactionId],
    );
    await this.announce(client, transactionId, 'reversal', { type: 'ledger_transaction', id: request.transactionId });
    return { transactionId, replayed: false };
  }

  // Fee schedules, versioned from params.ts.
  syncFeeSchedules(client: PoolClient, at: Date, prices?: Record<string, Price>) {
    return syncFeeSchedules(client, at, prices);
  }

  feeSchedule(db: Pool | PoolClient, line: string, at: Date): Promise<FeeSchedule> {
    return feeSchedule(db, line, at);
  }

  async feeFor(db: Pool | PoolClient, line: string, baseKobo: number, at: Date) {
    const { feeKobo, schedule } = await feeFor(db, line, baseKobo, at);
    return { feeKobo, scheduleId: schedule.id, version: schedule.version };
  }

  // A merchant's Chappi sales count toward its monthly fee cap.
  recordMerchantSales(client: PoolClient, storeId: string, kobo: number, at: Date = new Date()): Promise<void> {
    return recordMerchantSales(client, storeId, kobo, at);
  }

  merchantMonth(db: Pool | PoolClient, storeId: string, at: Date = new Date()): Promise<MerchantMonth> {
    return merchantMonth(db, storeId, at);
  }

  // Charges a merchant fee up to the cap. Revenue takes the whole fee; the merchant pays the
  // charged part and the cap rebate account carries the rest. Every entry cites the schedule.
  async chargeMerchantFee(
    client: PoolClient,
    request: {
      storeId: string;
      line: RevenueLine;
      baseKobo: number;
      idempotencyKey: string;
      source?: Posting['source'];
      at?: Date;
    },
  ): Promise<MerchantFee> {
    const at = request.at ?? new Date();
    const { feeKobo, schedule } = await feeFor(client, request.line, request.baseKobo, at);
    const done = await client.query<{ id: string }>('SELECT id FROM ledger.transactions WHERE idempotency_key = $1', [
      request.idempotencyKey,
    ]);
    if (done.rows[0]) {
      const parts = await client.query<{ purpose: string; amount: string }>(
        `SELECT a.purpose, e.amount_kobo AS amount FROM ledger.entries e JOIN ledger.accounts a ON a.id = e.account_id
         WHERE e.transaction_id = $1`,
        [done.rows[0].id],
      );
      const part = (purpose: string) => Number(parts.rows.find((p) => p.purpose === purpose)?.amount ?? 0);
      return {
        transactionId: done.rows[0].id,
        replayed: true,
        feeKobo: -part('revenue'),
        chargedKobo: part('merchant_payable'),
        rebatedKobo: part('cap_rebate'),
        scheduleVersion: schedule.version,
      };
    }
    if (feeKobo <= 0) throw new Error(`The ${request.line} fee on ${request.baseKobo} kobo rounds to nothing`);
    const { chargedKobo, rebatedKobo } = await splitAtCap(client, request.storeId, feeKobo, at);
    const entries: Entry[] = [
      { account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: request.line }, amountKobo: -feeKobo, feeScheduleId: schedule.id },
    ];
    if (chargedKobo > 0) {
      entries.push({
        account: { ownerType: 'merchant', ownerId: request.storeId, purpose: 'merchant_payable' },
        amountKobo: chargedKobo,
        feeScheduleId: schedule.id,
      });
    }
    if (rebatedKobo > 0) {
      entries.push({ account: { ownerType: 'chappi', purpose: 'cap_rebate' }, amountKobo: rebatedKobo, feeScheduleId: schedule.id });
    }
    const posted = await this.post(client, {
      kind: 'fee',
      idempotencyKey: request.idempotencyKey,
      entries,
      source: request.source,
      occurredAt: at,
      memo: `${request.line} v${schedule.version}`,
    });
    return { ...posted, feeKobo, chargedKobo, rebatedKobo, scheduleVersion: schedule.version };
  }

  // Points. Issued as a lot that matches its ledger credit (the database proves it), funded by
  // whoever pays for them, expiring after POINT_EXPIRY_MONTHS.
  async issuePoints(
    client: PoolClient,
    request: { shopperId: string; points: number; funder: Funder; idempotencyKey: string; source?: Posting['source']; at?: Date },
  ): Promise<Posted> {
    wholePoints(request.points);
    const at = request.at ?? new Date();
    const { from, to } = issueAccounts(request.shopperId, request.funder);
    const kobo = request.points * 100;
    const posted = await this.post(client, {
      kind: ISSUE_KIND[request.funder.type],
      idempotencyKey: request.idempotencyKey,
      entries: [
        { account: from, amountKobo: kobo },
        { account: to, amountKobo: -kobo },
      ],
      source: request.source,
      occurredAt: at,
    });
    if (!posted.replayed) {
      await addLot(client, {
        shopperId: request.shopperId,
        accountId: await this.accounts.idOf(client, to),
        funder: request.funder,
        transactionId: posted.transactionId,
        points: request.points,
        at,
      });
    }
    return posted;
  }

  // Spends points only through ledger.spend_points, then debits each funder's points account
  // for what it gave and credits where the value goes (the store, or a bills float).
  async spendPoints(
    client: PoolClient,
    request: {
      shopperId: string;
      points: number;
      idempotencyKey: string;
      to: AccountRef;
      kind?: 'redemption' | 'bill_purchase';
      source?: Posting['source'];
    },
  ): Promise<PointsSpent> {
    wholePoints(request.points);
    const done = await client.query<{ id: string }>('SELECT id FROM ledger.transactions WHERE idempotency_key = $1', [
      request.idempotencyKey,
    ]);
    if (done.rows[0]) {
      const lots = await client.query<{ lot_id: string; funder_type: string; funder_id: string | null; points: string }>(
        `SELECT c.lot_id, l.funder_type, l.funder_id, c.points FROM ledger.point_lot_consumptions c
         JOIN ledger.point_lots l ON l.id = c.lot_id WHERE c.transaction_id = $1`,
        [done.rows[0].id],
      );
      return {
        transactionId: done.rows[0].id,
        replayed: true,
        lots: lots.rows.map((l) => ({ lotId: l.lot_id, funderType: l.funder_type, funderId: l.funder_id, points: Number(l.points) })),
      };
    }
    const to = await this.accounts.idOf(client, request.to);
    const kind = request.kind ?? 'redemption';
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO ledger.transactions (kind, idempotency_key, source_type, source_id, source_event_id, occurred_at)
       VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
      [kind, request.idempotencyKey, request.source?.type ?? null, request.source?.id ?? null, request.source?.eventId ?? null],
    );
    const transactionId = inserted.rows[0].id;
    const lots = await takePoints(client, request.shopperId, request.points, transactionId);
    const byAccount = new Map<string, number>();
    for (const lot of lots) byAccount.set(lot.accountId, (byAccount.get(lot.accountId) ?? 0) + lot.points * 100);
    for (const [accountId, kobo] of byAccount) {
      await client.query('INSERT INTO ledger.entries (transaction_id, account_id, amount_kobo) VALUES ($1, $2, $3)', [
        transactionId,
        accountId,
        kobo,
      ]);
    }
    await client.query('INSERT INTO ledger.entries (transaction_id, account_id, amount_kobo) VALUES ($1, $2, $3)', [
      transactionId,
      to,
      -request.points * 100,
    ]);
    await this.announce(client, transactionId, kind, request.source);
    return {
      transactionId,
      replayed: false,
      lots: lots.map((lot) => ({ lotId: lot.lotId, funderType: lot.funderType, funderId: lot.funderId, points: lot.points })),
    };
  }

  // Expires points through ledger.expire_points: each returns to whoever funded it.
  async expirePoints(client: PoolClient, asOf: Date = new Date()): Promise<number> {
    const found = await client.query<{ expired: number }>('SELECT ledger.expire_points($1) AS expired', [asOf]);
    return found.rows[0].expired;
  }

  pointsOf(db: Pool | PoolClient, shopperId: string, at: Date = new Date()): Promise<number> {
    return pointsOf(db, shopperId, at);
  }

  // The shopper's points activity, newest first: one line per transaction that moved their
  // points, with the store when a store was on the other side.
  async pointsHistory(
    db: Pool | PoolClient,
    shopperId: string,
    page: { cursor?: string; limit?: number } = {},
  ): Promise<{ items: PointsActivity[]; nextCursor: string | null }> {
    const limit = Math.min(100, Math.max(1, page.limit ?? 30));
    const start = Math.max(0, Number(page.cursor ?? '0') || 0);
    const rows = await db.query<{ id: string; kind: string; occurred_at: Date; kobo: string; store_id: string | null }>(
      `WITH mine AS (
         SELECT e.transaction_id, sum(e.amount_kobo) AS kobo
         FROM ledger.entries e JOIN ledger.accounts a ON a.id = e.account_id
         WHERE a.owner_type = 'shopper' AND a.owner_id = $1 AND a.purpose LIKE 'points\_%'
         GROUP BY e.transaction_id HAVING sum(e.amount_kobo) <> 0)
       SELECT t.id, t.kind, t.occurred_at, m.kobo,
              (SELECT a2.owner_id FROM ledger.entries e2 JOIN ledger.accounts a2 ON a2.id = e2.account_id
                WHERE e2.transaction_id = t.id AND a2.owner_type = 'merchant' LIMIT 1) AS store_id
       FROM mine m JOIN ledger.transactions t ON t.id = m.transaction_id
       ORDER BY t.occurred_at DESC, t.id DESC OFFSET $2 LIMIT $3`,
      [shopperId, start, limit + 1],
    );
    const items = rows.rows.slice(0, limit).map((row) => ({
      id: row.id,
      // Points accounts are credit accounts: a credit (negative kobo) adds points.
      points: -Number(row.kobo) / POINT_VALUE_KOBO,
      kind: row.kind,
      description: ACTIVITY[row.kind] ?? 'Points activity',
      storeId: row.store_id,
      at: row.occurred_at.toISOString(),
    }));
    return { items, nextCursor: rows.rows.length > limit ? String(start + limit) : null };
  }

  pointsOutstanding(db: Pool | PoolClient): Promise<number> {
    return pointsOutstanding(db);
  }

  // Ledger rule 6: points outstanding must equal the funded cash the payment partner holds for
  // them. Every check is kept; a difference publishes ledger.points_gap for finance.
  async checkPointsGap(client: PoolClient, fundedCashKobo: number): Promise<PointsGapCheck> {
    const outstandingKobo = await pointsOutstanding(client);
    const saved = await client.query<{ id: string; gap_kobo: string }>(
      `INSERT INTO ledger.points_gap_checks (points_outstanding_kobo, funded_cash_kobo) VALUES ($1, $2)
       RETURNING id, gap_kobo`,
      [outstandingKobo, fundedCashKobo],
    );
    const check = { checkId: saved.rows[0].id, outstandingKobo, fundedCashKobo, gapKobo: Number(saved.rows[0].gap_kobo) };
    if (check.gapKobo !== 0) {
      await publishEvent(client, {
        schema: 'ledger',
        aggregateType: 'points_gap_check',
        aggregateId: check.checkId,
        eventType: 'ledger.points_gap',
        payload: { checkId: check.checkId, gapKobo: check.gapKobo, outstandingKobo, fundedCashKobo },
      });
    }
    return check;
  }

  // Read APIs. A balance is signed like an entry: credit balances are negative.
  // A store's money in a period, by kind (the MoneyLine of the API): positive is paid to the
  // store, negative is taken from it. Payouts themselves are left out.
  async merchantLines(db: Pool | PoolClient, storeId: string, from: Date, to: Date): Promise<MerchantLine[]> {
    const payable = await this.accounts.idOf(db, { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_payable' });
    const found = await db.query<{ kind: string; fee_schedule_id: string | null; revenue_line: string | null; amount: string; source: string }>(
      `SELECT coalesce(rt.kind, t.kind) AS kind, e.fee_schedule_id,
              (SELECT a2.revenue_line FROM ledger.entries e2 JOIN ledger.accounts a2 ON a2.id = e2.account_id
                WHERE e2.transaction_id = coalesce(rt.id, t.id) AND a2.purpose = 'revenue' LIMIT 1) AS revenue_line,
              e.amount_kobo AS amount, coalesce(t.source_id::text, t.id::text) AS source
       FROM ledger.entries e JOIN ledger.transactions t ON t.id = e.transaction_id
       LEFT JOIN ledger.transactions rt ON rt.id = t.reverses_id
       WHERE e.account_id = $1 AND t.occurred_at >= $2 AND t.occurred_at < $3 AND coalesce(rt.kind, t.kind) <> 'payout'`,
      [payable, from, to],
    );
    const lines = new Map<MerchantLineKind, { amountKobo: number; sources: Set<string> }>();
    for (const row of found.rows) {
      const kind = merchantLineKind(row.kind, row.fee_schedule_id !== null, row.revenue_line);
      const line = lines.get(kind) ?? { amountKobo: 0, sources: new Set<string>() };
      line.amountKobo -= Number(row.amount);
      line.sources.add(row.source);
      lines.set(kind, line);
    }
    return [...lines].map(([kind, line]) => ({ kind, amountKobo: line.amountKobo, count: line.sources.size }));
  }

  // What a store is owed now, its held campaign bonuses, today's verified sales and points, and
  // the month's sales, fees and fee cap (revenue rule 3).
  async merchantFigures(db: Pool | PoolClient, storeId: string, at: Date): Promise<MerchantFigures> {
    const due = -(await this.balance(db, { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_payable' }));
    const held = -(await this.balance(db, { ownerType: 'merchant', ownerId: storeId, purpose: 'merchant_bonus_held' }));
    const today = await db.query<{ n: string; kobo: string; points: string }>(
      `SELECT count(*) AS n, coalesce(sum(sale_kobo), 0) AS kobo, coalesce(sum(points), 0) AS points FROM ledger.sale_rewards
       WHERE store_id = $1 AND status = 'posted' AND platform.lagos_date(sold_at) = platform.lagos_date($2)`,
      [storeId, at],
    );
    const month = await db.query<{ sales: string; fees: string; cap_bps: number }>(
      `SELECT chappi_sales_kobo AS sales, fees_charged_kobo AS fees, cap_bps FROM ledger.merchant_fee_months
       WHERE store_id = $1 AND month = date_trunc('month', platform.lagos_date($2))::date`,
      [storeId, at],
    );
    const m = month.rows[0];
    const sales = m ? Number(m.sales) : 0;
    return {
      dueKobo: Math.max(0, due),
      heldBonusKobo: Math.max(0, held),
      todaySalesKobo: Number(today.rows[0].kobo),
      todayVerifiedSales: Number(today.rows[0].n),
      todayPointsGiven: Number(today.rows[0].points),
      monthSalesKobo: sales,
      monthFeesKobo: m ? Number(m.fees) : 0,
      monthFeeCapKobo: Math.floor((sales * (m?.cap_bps ?? MERCHANT_MONTHLY_FEE_CAP_BPS)) / 10_000),
    };
  }

  // Each month's sales, fees before and after the cap, for a store's statements.
  async merchantMonths(db: Pool | PoolClient, storeId: string): Promise<{ month: string; salesKobo: number; feesChargedKobo: number; feesRebatedKobo: number; capBps: number }[]> {
    const found = await db.query<{ month: string; sales: string; charged: string; rebated: string; cap_bps: number }>(
      `SELECT to_char(month, 'YYYY-MM') AS month, chappi_sales_kobo AS sales, fees_charged_kobo AS charged,
              fees_rebated_kobo AS rebated, cap_bps
       FROM ledger.merchant_fee_months WHERE store_id = $1 ORDER BY month DESC LIMIT 24`,
      [storeId],
    );
    return found.rows.map((r) => ({
      month: r.month,
      salesKobo: Number(r.sales),
      feesChargedKobo: Number(r.charged),
      feesRebatedKobo: Number(r.rebated),
      capBps: r.cap_bps,
    }));
  }

  // Points redemptions at a store over the last 90 days, as a monthly average (Credit rail).
  async monthlyRedemptions(db: Pool | PoolClient, storeId: string, at: Date): Promise<number> {
    const found = await db.query<{ n: string }>(
      `SELECT count(DISTINCT t.id) AS n FROM ledger.transactions t JOIN ledger.entries e ON e.transaction_id = t.id
       JOIN ledger.accounts a ON a.id = e.account_id
       WHERE t.kind = 'redemption' AND a.owner_type = 'merchant' AND a.owner_id = $1
         AND t.occurred_at > $2::timestamptz - interval '90 days' AND t.occurred_at <= $2`,
      [storeId, at],
    );
    return Math.floor(Number(found.rows[0].n) / 3);
  }

  // Stores Chappi owes money to, for the daily payout run.
  async merchantsOwed(db: Pool | PoolClient): Promise<{ storeId: string; dueKobo: number }[]> {
    const found = await db.query<{ owner_id: string; balance_kobo: string }>(
      `SELECT a.owner_id, b.balance_kobo FROM ledger.balances b JOIN ledger.accounts a ON a.id = b.account_id
       WHERE a.owner_type = 'merchant' AND a.purpose = 'merchant_payable' AND b.balance_kobo < 0 ORDER BY a.owner_id`,
    );
    return found.rows.map((r) => ({ storeId: r.owner_id, dueKobo: -Number(r.balance_kobo) }));
  }

  async balance(db: Pool | PoolClient, account: AccountRef): Promise<number> {
    const id = await this.accounts.idOf(db, account);
    const found = await db.query<{ balance_kobo: string }>('SELECT balance_kobo FROM ledger.balances WHERE account_id = $1', [id]);
    return found.rows[0] ? kobo(found.rows[0].balance_kobo) : 0;
  }

  async entriesBySource(db: Pool | PoolClient, sourceType: string, sourceId: string): Promise<LedgerEntry[]> {
    const found = await db.query<{
      transaction_id: string;
      kind: string;
      account_id: string;
      amount_kobo: string;
      fee_schedule_id: string | null;
      posted_at: Date;
    }>(
      `SELECT e.transaction_id, t.kind, e.account_id, e.amount_kobo, e.fee_schedule_id, t.posted_at
       FROM ledger.transactions t JOIN ledger.entries e ON e.transaction_id = t.id
       WHERE t.source_type = $1 AND t.source_id = $2
       ORDER BY t.posted_at, e.id`,
      [sourceType, sourceId],
    );
    return found.rows.map((row) => ({
      transactionId: row.transaction_id,
      kind: row.kind,
      accountId: row.account_id,
      amountKobo: kobo(row.amount_kobo),
      feeScheduleId: row.fee_schedule_id,
      postedAt: row.posted_at.toISOString(),
    }));
  }

  // The sum of every balance, which double entry keeps at zero, and how many transactions exist.
  async trialBalance(db: Pool | PoolClient): Promise<{ totalKobo: number; transactions: number }> {
    const found = await db.query<{ total: string; transactions: number }>(
      `SELECT (SELECT coalesce(sum(balance_kobo), 0) FROM ledger.balances) AS total,
              (SELECT count(*)::int FROM ledger.transactions) AS transactions`,
    );
    return { totalKobo: kobo(found.rows[0].total), transactions: found.rows[0].transactions };
  }
}

export type MerchantLineKind =
  | 'order_payments'
  | 'redemptions'
  | 'collections'
  | 'bonuses_released'
  | 'rewards_fee'
  | 'order_commission'
  | 'collections_fee'
  | 'points_funded'
  | 'credit_repayment'
  | 'bill_purchases'
  | 'cap_rebate';

export interface MerchantLine {
  kind: MerchantLineKind;
  amountKobo: number;
  count: number;
}

export interface MerchantFigures {
  dueKobo: number;
  heldBonusKobo: number;
  todaySalesKobo: number;
  todayVerifiedSales: number;
  todayPointsGiven: number;
  monthSalesKobo: number;
  monthFeesKobo: number;
  monthFeeCapKobo: number;
}

const FEE_LINES: Record<string, MerchantLineKind> = {
  order_commission: 'order_commission',
  collections: 'collections_fee',
  rewards_fee: 'rewards_fee',
};

const KIND_LINES: Record<string, MerchantLineKind> = {
  order_settlement: 'order_payments',
  order_refund: 'order_payments',
  redemption: 'redemptions',
  collection: 'collections',
  bonus_release: 'bonuses_released',
  clawback: 'bonuses_released',
  credit_repayment: 'credit_repayment',
  bill_purchase: 'bill_purchases',
};

// Which line of a store's money a posting on its payable belongs to.
export function merchantLineKind(kind: string, isFee: boolean, revenueLine: string | null): MerchantLineKind {
  if (kind === 'fee' || (kind === 'sale_rewards' && isFee)) return FEE_LINES[revenueLine ?? ''] ?? 'rewards_fee';
  return KIND_LINES[kind] ?? 'points_funded';
}

