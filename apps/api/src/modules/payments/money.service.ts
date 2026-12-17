import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { MERCHANT_PAYOUT_MAX_DAYS, PAYOUT_RUN_APPROVALS } from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';
import type { PaymentPartner } from './partners.js';

type Db = Pool | PoolClient;
type LineKind =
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
type Line = { kind: LineKind; amountKobo: number; count: number };
type Payable =
  | { ownerType: 'merchant'; ownerId: string; purpose: 'merchant_payable' }
  | { ownerType: 'partner'; purpose: 'cash_at_partner' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 86_400_000;
const MONEY_ROLES = new Set(['owner', 'store_manager']);
const POINT_KINDS: Record<string, 'earned' | 'brand_earned' | 'redeemed' | 'bill_purchase' | 'opening_balance'> = {
  sale_rewards: 'earned',
  check_in: 'earned',
  campaign_reward: 'brand_earned',
  redemption: 'redeemed',
  order_settlement: 'redeemed',
  bill_purchase: 'bill_purchase',
  migration: 'opening_balance',
};

export interface MoneyDependencies {
  pool: Pool;
  partner: PaymentPartner;
  // Account numbers are kept encrypted (Identity's field cipher).
  cipher: { encrypt(value: string): Buffer; decrypt(value: Buffer): string };
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  stores: { nameOf(db: Db, storeId: string): Promise<string | null> };
  // Repays stock credit from a payout before it is sent (Credit rail); returns what it took.
  repayFromPayout?: (client: PoolClient, input: { storeId: string; payoutLineId: string; payoutKobo: number }) => Promise<number>;
  // Money held by open fraud cases, by store (Fraud and risk).
  holds: () => Promise<{ storeId: string; heldKobo: number }[]>;
  ledger: {
    merchantLines(db: Db, storeId: string, from: Date, to: Date): Promise<Line[]>;
    merchantFigures(db: Db, storeId: string, at: Date): Promise<{
      dueKobo: number;
      heldBonusKobo: number;
      todaySalesKobo: number;
      todayVerifiedSales: number;
      todayPointsGiven: number;
      monthSalesKobo: number;
      monthFeesKobo: number;
      monthFeeCapKobo: number;
    }>;
    merchantMonths(db: Db, storeId: string): Promise<{ month: string; salesKobo: number; feesChargedKobo: number; feesRebatedKobo: number; capBps: number }[]>;
    merchantsOwed(db: Db): Promise<{ storeId: string; dueKobo: number }[]>;
    post(
      client: PoolClient,
      posting: { kind: 'payout'; idempotencyKey: string; entries: { account: Payable; amountKobo: number }[]; source?: { type: string; id?: string }; occurredAt?: Date },
    ): Promise<{ transactionId: string }>;
    pointsHistory(db: Db, shopperId: string, page?: { cursor?: string; limit?: number }): Promise<{ items: { id: string; points: number; kind: string; storeId: string | null; at: string }[]; nextCursor: string | null }>;
    pointsOf(db: Db, shopperId: string): Promise<number>;
  };
  now?: () => Date;
}

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

const lagos = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);
// Midnight in Lagos at the start of a date, as an instant.
const dayStart = (date: string) => new Date(`${date}T00:00:00+01:00`);
const addDays = (date: string, days: number) => lagos(new Date(dayStart(date).getTime() + days * DAY_MS));

interface LineRow {
  id: string;
  run_id: string;
  party_id: string;
  amount_kobo: string;
  status: 'pending' | 'sent' | 'settled' | 'failed';
  partner_ref: string | null;
  paid_at: Date | null;
  business_date: string;
}

// A store's money (wallet, payouts, statements, payout account) and Chappi's daily payout run,
// approved by PAYOUT_RUN_APPROVALS different finance staff before it goes to the bank.
export class Money {
  constructor(private readonly deps: MoneyDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async owner(db: Db, caller: Caller, storeId: string): Promise<void> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    const role = await this.deps.roleAt(db, caller, storeId);
    if (!role) throw failure(404, 'not_found', 'No such store');
    if (!MONEY_ROLES.has(role)) throw failure(403, 'forbidden', 'Only the owner or manager sees the money');
  }

  async hasAccount(db: Db, storeId: string): Promise<boolean> {
    return (await this.account(db, storeId)) !== null;
  }

  async banks(): Promise<{ items: { code: string; name: string }[] }> {
    return { items: await this.deps.partner.banks() };
  }

  private async account(db: Db, storeId: string): Promise<{ id: string; bankName: string; accountNumberLast4: string; accountName: string; bankCode: string; numberEnc: Buffer } | null> {
    const found = await db.query<{ id: string; bank_name: string | null; account_last4: string | null; account_name: string; bank_code: string; account_number_enc: Buffer }>(
      `SELECT id, bank_name, account_last4, account_name, bank_code, account_number_enc FROM payments.payout_accounts
       WHERE party_type = 'merchant' AND party_id = $1 AND retired_at IS NULL`,
      [storeId],
    );
    const row = found.rows[0];
    if (!row) return null;
    const number = this.deps.cipher.decrypt(row.account_number_enc);
    return {
      id: row.id,
      bankName: row.bank_name ?? row.bank_code,
      accountNumberLast4: row.account_last4 ?? number.slice(-4),
      accountName: row.account_name,
      bankCode: row.bank_code,
      numberEnc: row.account_number_enc,
    };
  }

  async setAccount(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>) {
    await this.owner(client, caller, storeId);
    const { bankCode, accountNumber } = body;
    const bank = (await this.deps.partner.banks()).find((b) => b.code === bankCode);
    if (!bank) throw failure(400, 'unknown_bank', 'Choose a bank from the list');
    if (typeof accountNumber !== 'string' || !/^[0-9]{10}$/.test(accountNumber)) throw failure(400, 'invalid_account', 'Account numbers have 10 digits');
    const resolved = await this.deps.partner.resolveAccount(bank.code, accountNumber);
    if (!resolved) throw failure(400, 'account_not_found', 'The bank does not know this account');
    await client.query(
      `UPDATE payments.payout_accounts SET retired_at = $2 WHERE party_type = 'merchant' AND party_id = $1 AND retired_at IS NULL`,
      [storeId, this.now()],
    );
    const saved = await client.query<{ id: string }>(
      `INSERT INTO payments.payout_accounts (party_type, party_id, bank_code, account_number_enc, account_name, verified_at, bank_name, account_last4)
       VALUES ('merchant', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [storeId, bank.code, this.deps.cipher.encrypt(accountNumber), resolved.accountName, this.now(), bank.name, accountNumber.slice(-4)],
    );
    await publishEvent(client, {
      schema: 'payments',
      aggregateType: 'payout_account',
      aggregateId: saved.rows[0].id,
      eventType: 'payout_account.set',
      payload: { storeId, bankCode: bank.code, setBy: caller.id },
    });
    return { bankName: bank.name, accountNumberLast4: accountNumber.slice(-4), accountName: resolved.accountName };
  }

  async wallet(db: Db, caller: Caller, storeId: string) {
    await this.owner(db, caller, storeId);
    const now = this.now();
    const figures = await this.deps.ledger.merchantFigures(db, storeId, now);
    const account = await this.account(db, storeId);
    return {
      storeId,
      ...figures,
      nextPayoutOn: addDays(lagos(now), MERCHANT_PAYOUT_MAX_DAYS),
      account: account ? { bankName: account.bankName, accountNumberLast4: account.accountNumberLast4, accountName: account.accountName } : null,
    };
  }

  private async payoutView(db: Db, row: LineRow) {
    const lines = await this.deps.ledger.merchantLines(db, row.party_id, dayStart(row.business_date), dayStart(addDays(row.business_date, 1)));
    return {
      id: row.id,
      storeId: row.party_id,
      forDate: row.business_date,
      payOn: addDays(row.business_date, MERCHANT_PAYOUT_MAX_DAYS),
      lines,
      netKobo: Number(row.amount_kobo),
      status: row.status === 'settled' ? 'paid' : row.status === 'failed' ? 'failed' : 'scheduled',
      bankReference: row.partner_ref,
      paidAt: row.paid_at?.toISOString() ?? null,
    };
  }

  private static LINE_COLUMNS = `l.id, l.run_id, l.party_id, l.amount_kobo, l.status, l.partner_ref, l.paid_at,
    to_char(r.business_date, 'YYYY-MM-DD') AS business_date`;

  async payouts(db: Db, caller: Caller, storeId: string, query: { cursor?: string; limit?: string }) {
    await this.owner(db, caller, storeId);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
    const start = Math.max(0, Number(query.cursor) || 0);
    const found = await db.query<LineRow>(
      `SELECT ${Money.LINE_COLUMNS} FROM payments.payout_lines l JOIN payments.payout_runs r ON r.id = l.run_id
       WHERE l.party_type = 'merchant' AND l.party_id = $1 ORDER BY r.business_date DESC, l.id DESC OFFSET $2 LIMIT $3`,
      [storeId, start, limit + 1],
    );
    const items = [];
    for (const row of found.rows.slice(0, limit)) items.push(await this.payoutView(db, row));
    return { items, nextCursor: found.rows.length > limit ? String(start + limit) : null };
  }

  async payout(db: Db, caller: Caller, payoutId: string) {
    const found = UUID.test(payoutId)
      ? await db.query<LineRow>(
          `SELECT ${Money.LINE_COLUMNS} FROM payments.payout_lines l JOIN payments.payout_runs r ON r.id = l.run_id
           WHERE l.id = $1 AND l.party_type = 'merchant'`,
          [payoutId],
        )
      : { rows: [] as LineRow[] };
    const row = found.rows[0];
    if (!row || !MONEY_ROLES.has((await this.deps.roleAt(db, caller, row.party_id)) ?? '')) throw failure(404, 'not_found', 'No such payout');
    return this.payoutView(db, row);
  }

  async statements(db: Db, caller: Caller, storeId: string) {
    await this.owner(db, caller, storeId);
    const months = await this.deps.ledger.merchantMonths(db, storeId);
    const current = lagos(this.now()).slice(0, 7);
    if (!months.some((m) => m.month === current)) months.unshift({ month: current, salesKobo: 0, feesChargedKobo: 0, feesRebatedKobo: 0, capBps: 0 });
    const items = [];
    for (const m of months) {
      const from = dayStart(`${m.month}-01`);
      const next = new Date(from.getTime() + 32 * DAY_MS);
      const to = dayStart(`${lagos(next).slice(0, 7)}-01`);
      const lines = await this.deps.ledger.merchantLines(db, storeId, from, to);
      if (m.feesRebatedKobo > 0) lines.push({ kind: 'cap_rebate', amountKobo: m.feesRebatedKobo, count: 0 });
      items.push({
        id: `${storeId}:${m.month}`,
        storeId,
        month: m.month,
        lines,
        salesKobo: m.salesKobo,
        feesBeforeCapKobo: m.feesChargedKobo + m.feesRebatedKobo,
        feeCapKobo: Math.floor((m.salesKobo * m.capBps) / 10_000),
        feesChargedKobo: m.feesChargedKobo,
        netPaidKobo: lines.reduce((sum, l) => sum + l.amountKobo, 0),
      });
    }
    return { items };
  }

  // The day's run: every store owed money with a payout account, less what open fraud cases hold.
  async buildRun(client: PoolClient, forDate: string): Promise<string | null> {
    const made = await client.query<{ id: string }>(
      `INSERT INTO payments.payout_runs (partner, business_date) VALUES ($1, $2) ON CONFLICT (partner, business_date) DO NOTHING RETURNING id`,
      [this.deps.partner.name, forDate],
    );
    const runId = made.rows[0]?.id;
    if (!runId) return null;
    const holds = new Map((await this.deps.holds()).map((h) => [h.storeId, h.heldKobo]));
    let heldKobo = 0;
    for (const owed of await this.deps.ledger.merchantsOwed(client)) {
      const account = await this.account(client, owed.storeId);
      if (!account) continue;
      const held = Math.min(owed.dueKobo, holds.get(owed.storeId) ?? 0);
      heldKobo += held;
      if (owed.dueKobo - held <= 0) continue;
      await client.query(
        `INSERT INTO payments.payout_lines (run_id, party_type, party_id, payout_account_id, amount_kobo) VALUES ($1, 'merchant', $2, $3, $4)`,
        [runId, owed.storeId, account.id, owed.dueKobo - held],
      );
    }
    await client.query('UPDATE payments.payout_runs SET held_kobo = $2 WHERE id = $1', [runId, heldKobo]);
    await publishEvent(client, { schema: 'payments', aggregateType: 'payout_run', aggregateId: runId, eventType: 'payout_run.built', payload: { runId, forDate } });
    return runId;
  }

  private async runView(db: Db, runId: string) {
    const found = await db.query<{ id: string; business_date: string; status: string; held_kobo: string; stores: string; total: string }>(
      `SELECT r.id, to_char(r.business_date, 'YYYY-MM-DD') AS business_date, r.status, r.held_kobo,
              (SELECT count(*) FROM payments.payout_lines l WHERE l.run_id = r.id) AS stores,
              (SELECT coalesce(sum(amount_kobo), 0) FROM payments.payout_lines l WHERE l.run_id = r.id) AS total
       FROM payments.payout_runs r WHERE r.id = $1`,
      [runId],
    );
    const run = found.rows[0];
    const approvals = await db.query<{ approved_by: string }>('SELECT approved_by FROM payments.payout_run_approvals WHERE run_id = $1 ORDER BY approved_at', [runId]);
    return {
      id: run.id,
      forDate: run.business_date,
      stores: Number(run.stores),
      totalKobo: Number(run.total),
      heldKobo: Number(run.held_kobo),
      status: run.status === 'building' ? 'awaiting_approval' : 'sent',
      approvals: approvals.rows.map((a) => a.approved_by),
    };
  }

  async runs(db: Db) {
    const found = await db.query<{ id: string }>(`SELECT id FROM payments.payout_runs WHERE partner = $1 ORDER BY business_date DESC LIMIT 60`, [this.deps.partner.name]);
    const items = [];
    for (const row of found.rows) items.push(await this.runView(db, row.id));
    return { items };
  }

  // The second different approver sends the run: each line is posted off the store's payable
  // and sent to the bank.
  async approve(client: PoolClient, caller: Caller, runId: string) {
    const found = UUID.test(runId) ? await client.query<{ status: string }>('SELECT status FROM payments.payout_runs WHERE id = $1 FOR UPDATE', [runId]) : { rows: [] };
    const run = found.rows[0];
    if (!run) throw failure(404, 'not_found', 'No such payout run');
    if (run.status !== 'building') throw failure(409, 'run_sent', 'This run has gone to the bank');
    const already = await client.query('SELECT 1 FROM payments.payout_run_approvals WHERE run_id = $1 AND approved_by = $2', [runId, caller.id]);
    if (already.rows[0]) throw failure(409, 'already_approved', 'A second, different approver is needed');
    await client.query('INSERT INTO payments.payout_run_approvals (run_id, approved_by) VALUES ($1, $2)', [runId, caller.id]);
    const count = await client.query<{ n: string }>('SELECT count(*) AS n FROM payments.payout_run_approvals WHERE run_id = $1', [runId]);
    if (Number(count.rows[0].n) >= PAYOUT_RUN_APPROVALS) await this.send(client, runId);
    await publishEvent(client, { schema: 'payments', aggregateType: 'payout_run', aggregateId: runId, eventType: 'payout_run.approved', payload: { runId, approvedBy: caller.id } });
    return this.runView(client, runId);
  }

  private async send(client: PoolClient, runId: string): Promise<void> {
    const lines = await client.query<{ id: string; party_id: string; amount_kobo: string; payout_account_id: string }>(
      `SELECT id, party_id, amount_kobo, payout_account_id FROM payments.payout_lines WHERE run_id = $1 AND status = 'pending' ORDER BY id FOR UPDATE`,
      [runId],
    );
    for (const line of lines.rows) {
      const due = (await this.deps.ledger.merchantFigures(client, line.party_id, this.now())).dueKobo;
      const gross = Math.min(Number(line.amount_kobo), due);
      const repaid = gross > 0 && this.deps.repayFromPayout ? await this.deps.repayFromPayout(client, { storeId: line.party_id, payoutLineId: line.id, payoutKobo: gross }) : 0;
      const amount = gross - repaid;
      if (amount <= 0) {
        await client.query(`UPDATE payments.payout_lines SET status = 'failed', attempts = attempts + 1 WHERE id = $1`, [line.id]);
        continue;
      }
      const account = await client.query<{ bank_code: string; account_number_enc: Buffer; account_name: string }>(
        'SELECT bank_code, account_number_enc, account_name FROM payments.payout_accounts WHERE id = $1',
        [line.payout_account_id],
      );
      const posted = await this.deps.ledger.post(client, {
        kind: 'payout',
        idempotencyKey: `payout-line:${line.id}`,
        entries: [
          { account: { ownerType: 'merchant', ownerId: line.party_id, purpose: 'merchant_payable' }, amountKobo: amount },
          { account: { ownerType: 'partner', purpose: 'cash_at_partner' }, amountKobo: -amount },
        ],
        source: { type: 'payout_line', id: line.id },
      });
      const sent = await this.deps.partner.sendPayout({
        reference: line.id,
        bankCode: account.rows[0].bank_code,
        accountNumber: this.deps.cipher.decrypt(account.rows[0].account_number_enc),
        accountName: account.rows[0].account_name,
        amountKobo: amount,
      });
      await client.query(
        `UPDATE payments.payout_lines SET amount_kobo = $2, status = $3, partner_ref = $4, ledger_transaction_id = $5,
           attempts = attempts + 1, paid_at = $6 WHERE id = $1`,
        [line.id, amount, sent.settled ? 'settled' : 'sent', sent.partnerRef, posted.transactionId, sent.settled ? this.now() : null],
      );
      await publishEvent(client, {
        schema: 'payments',
        aggregateType: 'payout',
        aggregateId: line.id,
        eventType: sent.settled ? 'payout.paid' : 'payout.sent',
        payload: { payoutId: line.id, storeId: line.party_id, amountKobo: amount },
      });
    }
    await client.query(`UPDATE payments.payout_runs SET status = 'sent', sent_at = $2 WHERE id = $1`, [runId, this.now()]);
  }

  // Ops support: a shopper's points movements and balance.
  async shopperPoints(db: Db, shopperId: string) {
    if (!UUID.test(shopperId)) throw failure(404, 'not_found', 'No such shopper');
    const history = await this.deps.ledger.pointsHistory(db, shopperId, { limit: 100 });
    const items = [];
    for (const item of history.items) {
      items.push({
        at: item.at,
        kind: POINT_KINDS[item.kind] ?? (item.points < 0 ? 'redeemed' : 'earned'),
        points: item.points,
        storeName: item.storeId ? await this.deps.stores.nameOf(db, item.storeId) : null,
        reference: item.id,
      });
    }
    return { shopperId, balance: await this.deps.ledger.pointsOf(db, shopperId), items };
  }
}

