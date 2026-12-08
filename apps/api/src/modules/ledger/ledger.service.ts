import type { Pool, PoolClient } from 'pg';
import { publishEvent } from '../../events.js';
import { Accounts, type AccountRef, type RevenueLine } from './accounts.js';
import { merchantMonth, recordMerchantSales, splitAtCap, type MerchantMonth } from './cap.js';
import { feeFor, feeSchedule, syncFeeSchedules, type FeeSchedule, type Price } from './fees.js';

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
  | 'adjustment';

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
export class LedgerService {
  private readonly accounts = new Accounts();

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

  // Read APIs. A balance is signed like an entry: credit balances are negative.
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
