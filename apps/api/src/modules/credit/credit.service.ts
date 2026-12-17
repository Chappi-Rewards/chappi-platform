import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
  GROWTH_CREDIT_MAX_KOBO,
  GROWTH_CREDIT_MAX_MONTHS_OF_SALES,
  GROWTH_CREDIT_MAX_TERM_MONTHS,
  MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS,
  PARTNER_STORE_MAX_FRAUD_FLAG_BPS,
  PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
  PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
  PARTNER_STORE_MIN_MONTHS,
  PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS,
} from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';
import type { CreditPartner } from './partners.js';

type Db = Pool | PoolClient;
type Rule =
  | 'months_on_chappi'
  | 'verified_sale_every_week'
  | 'average_monthly_sales'
  | 'average_monthly_redemptions'
  | 'fraud_flag_rate'
  | 'order_acceptance_rate'
  | 'stock_checks_on_time'
  | 'no_missed_repayment';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MONTH_MS = 30 * 86_400_000;
const WEEKS_CHECKED = 8;
const OWNER_ROLES = new Set(['owner', 'store_manager']);

// What the Credit rail knows about a store, each from the module that owns it.
export interface CreditFacts {
  openedAt: Date;
  weeksWithSales: number;
  averageMonthlySalesKobo: number;
  averageMonthlyRedemptions: number;
  fraudFlagBps: number;
  orderAcceptanceBps: number | null;
  missedConfirmations: number;
  averageWeeklyPurchasesKobo: number;
  openStockCreditKobo: number;
}

export interface CreditDependencies {
  pool: Pool;
  partner: CreditPartner;
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  facts: (db: Db, storeId: string, at: Date) => Promise<CreditFacts>;
  // Distributors linked to the store (Supply routing), for growth credit paid to a supplier.
  suppliersOf: (db: Db, storeId: string) => Promise<string[]>;
  ledger: {
    post(
      client: PoolClient,
      posting: {
        kind: 'credit_repayment';
        idempotencyKey: string;
        entries: (
          | { account: { ownerType: 'merchant'; ownerId: string; purpose: 'merchant_payable' }; amountKobo: number }
          | { account: { ownerType: 'partner'; purpose: 'cash_at_partner' }; amountKobo: number }
        )[];
        source?: { type: string; id?: string };
      },
    ): Promise<{ transactionId: string }>;
  };
  now?: () => Date;
}

interface ApplicationRow {
  id: string;
  store_id: string;
  type: 'stock' | 'growth';
  product: 'conventional' | 'non_interest';
  status: string;
  approved_kobo: string | null;
  term_months: number | null;
  supplier_id: string | null;
  decline_reason: string | null;
  decided_at: Date | null;
  created_at: Date;
}

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

// Stock credit up to MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS of the store's restock purchases,
// for restock orders; growth credit for Partner Stores, paid to an approved supplier; both from
// the finance partner on the store's consent, repaid from payouts within the cap.
export class Credit {
  constructor(private readonly deps: CreditDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async owner(db: Db, caller: Caller, storeId: string): Promise<void> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    const role = await this.deps.roleAt(db, caller, storeId);
    if (!role) throw failure(404, 'not_found', 'No such store');
    if (!OWNER_ROLES.has(role)) throw failure(403, 'forbidden', 'Only the owner or manager handles credit');
  }

  private rules(f: CreditFacts, missedRepayment: boolean): { rule: Rule; met: boolean; current: number; target: number }[] {
    const months = Math.floor((this.now().getTime() - f.openedAt.getTime()) / MONTH_MS);
    const weeksNeeded = Math.min(WEEKS_CHECKED, Math.max(1, Math.floor((this.now().getTime() - f.openedAt.getTime()) / (7 * 86_400_000))));
    const flag = (rule: Rule, ok: boolean) => ({ rule, met: ok, current: ok ? 1 : 0, target: 1 });
    const acceptance = f.orderAcceptanceBps ?? 10_000;
    return [
      { rule: 'months_on_chappi', met: months >= PARTNER_STORE_MIN_MONTHS, current: months, target: PARTNER_STORE_MIN_MONTHS },
      flag('verified_sale_every_week', f.weeksWithSales >= weeksNeeded),
      {
        rule: 'average_monthly_sales',
        met: f.averageMonthlySalesKobo >= PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
        current: f.averageMonthlySalesKobo,
        target: PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
      },
      {
        rule: 'average_monthly_redemptions',
        met: f.averageMonthlyRedemptions >= PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
        current: f.averageMonthlyRedemptions,
        target: PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
      },
      { rule: 'fraud_flag_rate', met: f.fraudFlagBps < PARTNER_STORE_MAX_FRAUD_FLAG_BPS, current: f.fraudFlagBps, target: PARTNER_STORE_MAX_FRAUD_FLAG_BPS },
      { rule: 'order_acceptance_rate', met: acceptance >= PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS, current: acceptance, target: PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS },
      flag('stock_checks_on_time', f.missedConfirmations === 0),
      flag('no_missed_repayment', !missedRepayment),
    ];
  }

  private async live(db: Db, storeId: string, type: 'stock' | 'growth'): Promise<ApplicationRow | null> {
    const found = await db.query<ApplicationRow>(
      `SELECT id, store_id, type, product, status, approved_kobo, term_months, supplier_id, decline_reason, decided_at, created_at
       FROM credit.applications WHERE store_id = $1 AND type = $2 AND status IN ('approved', 'disbursed') ORDER BY created_at DESC LIMIT 1`,
      [storeId, type],
    );
    return found.rows[0] ?? null;
  }

  private async owed(db: Db, storeId: string): Promise<number> {
    const found = await db.query<{ drawn: string; repaid: string }>(
      `SELECT (SELECT coalesce(sum(amount_kobo), 0) FROM credit.draws WHERE store_id = $1) AS drawn,
              (SELECT coalesce(sum(amount_kobo), 0) FROM credit.payout_repayments WHERE store_id = $1) AS repaid`,
      [storeId],
    );
    return Math.max(0, Number(found.rows[0].drawn) - Number(found.rows[0].repaid));
  }

  private async state(db: Db, storeId: string) {
    const facts = await this.deps.facts(db, storeId, this.now());
    const rules = this.rules(facts, false);
    const partnerStore = rules.every((r) => r.met);
    const stock = await this.live(db, storeId, 'stock');
    const growth = await this.live(db, storeId, 'growth');
    const owed = await this.owed(db, storeId);
    const consent = await db.query('SELECT 1 FROM credit.store_consents WHERE store_id = $1 LIMIT 1', [storeId]);
    return {
      facts,
      rules,
      partnerStore,
      stock,
      growth,
      owed,
      consentGiven: Boolean(consent.rows[0]),
      stockLimit: facts.averageWeeklyPurchasesKobo * MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS,
      growthLimit: Math.min(facts.averageMonthlySalesKobo * GROWTH_CREDIT_MAX_MONTHS_OF_SALES, GROWTH_CREDIT_MAX_KOBO),
    };
  }

  async view(db: Db, caller: Caller, storeId: string) {
    await this.owner(db, caller, storeId);
    const s = await this.state(db, storeId);
    return {
      storeId,
      consentGiven: s.consentGiven,
      stockCredit: {
        status: s.stock ? 'approved' : 'not_applied',
        product: s.stock?.product ?? null,
        limitKobo: s.stock ? Number(s.stock.approved_kobo) : null,
        usedKobo: s.stock ? s.owed + s.facts.openStockCreditKobo : 0,
      },
      growthCredit: {
        status: s.growth ? 'approved' : s.partnerStore ? 'not_applied' : 'not_eligible',
        product: s.growth?.product ?? null,
        limitKobo: s.growth ? Number(s.growth.approved_kobo) : s.partnerStore ? s.growthLimit : null,
        usedKobo: s.growth ? Number(s.growth.approved_kobo) : 0,
      },
      owedKobo: s.owed,
      repaymentCapBps: CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
      partnerStore: { status: s.partnerStore ? 'partner_store' : 'not_qualified', rules: s.rules },
    };
  }

  private applicationView(row: ApplicationRow) {
    return {
      id: row.id,
      storeId: row.store_id,
      type: row.type,
      product: row.product,
      status: row.status === 'declined' ? 'declined' : 'approved',
      limitKobo: row.approved_kobo === null ? null : Number(row.approved_kobo),
      termMonths: row.term_months,
      supplierId: row.supplier_id,
      declineReason: row.decline_reason,
      decidedAt: (row.decided_at ?? row.created_at).toISOString(),
    };
  }

  async apply(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>) {
    await this.owner(client, caller, storeId);
    const { type, product, consentToShareSalesHistory, requestedKobo, supplierId } = body;
    if (type !== 'stock' && type !== 'growth') throw failure(400, 'invalid_application', 'Choose stock or growth credit');
    if (product !== 'conventional' && product !== 'non_interest') throw failure(400, 'invalid_product', 'Choose conventional or non-interest');
    if (consentToShareSalesHistory !== true) throw failure(400, 'consent_required', 'The finance partner needs consent to see your Chappi sales history');
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('credit:' || $1, 0))`, [storeId]);
    const s = await this.state(client, storeId);
    if (type === 'stock' && s.stock) throw failure(409, 'already_approved', 'Stock credit is already approved');
    if (type === 'growth' && !s.partnerStore) throw failure(409, 'not_partner_store', 'Growth credit is for Chappi Partner Stores');
    let requested = s.stockLimit;
    if (type === 'growth') {
      if (typeof supplierId !== 'string' || !(await this.deps.suppliersOf(client, storeId)).includes(supplierId)) {
        throw failure(400, 'supplier_required', 'Growth credit is paid to an approved supplier');
      }
      if (!Number.isSafeInteger(requestedKobo) || (requestedKobo as number) < 1) throw failure(400, 'amount_required', 'Say how much you need');
      requested = requestedKobo as number;
    }
    const consent = await client.query<{ id: string }>('INSERT INTO credit.store_consents (store_id, given_by, given_at) VALUES ($1, $2, $3) RETURNING id', [
      storeId,
      caller.id,
      this.now(),
    ]);
    // Chappi's own rules first; the partner decides what passes them.
    const reason =
      type === 'stock' && s.stockLimit <= 0
        ? 'no_purchase_history'
        : type === 'growth' && requested > s.growthLimit
          ? 'above_limit'
          : null;
    const decision = reason
      ? { approved: false as const, reason, partnerRef: null }
      : await this.deps.partner.decide({ storeId, type, product, requestedKobo: requested, facts: s.facts });
    const approved = decision.approved;
    const saved = await client.query<ApplicationRow>(
      `INSERT INTO credit.applications (store_id, partner, consent_id, requested_kobo, approved_kobo, status, partner_ref, decided_at,
         type, product, term_months, supplier_id, decline_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, store_id, type, product, status, approved_kobo, term_months, supplier_id, decline_reason, decided_at, created_at`,
      [
        storeId,
        this.deps.partner.name,
        consent.rows[0].id,
        Math.max(1, requested),
        approved ? decision.limitKobo : type === 'growth' ? s.growthLimit : null,
        approved ? 'approved' : 'declined',
        decision.partnerRef,
        this.now(),
        type,
        product,
        type === 'growth' && approved ? GROWTH_CREDIT_MAX_TERM_MONTHS : null,
        type === 'growth' ? supplierId : null,
        approved ? null : decision.reason,
      ],
    );
    await publishEvent(client, {
      schema: 'credit',
      aggregateType: 'credit_application',
      aggregateId: saved.rows[0].id,
      eventType: approved ? 'credit.approved' : 'credit.declined',
      payload: { storeId, type, product, limitKobo: approved ? decision.limitKobo : null },
    });
    return this.applicationView(saved.rows[0]);
  }

  async applications(db: Db, caller: Caller, storeId: string) {
    await this.owner(db, caller, storeId);
    const found = await db.query<ApplicationRow>(
      `SELECT id, store_id, type, product, status, approved_kobo, term_months, supplier_id, decline_reason, decided_at, created_at
       FROM credit.applications WHERE store_id = $1 AND status <> 'submitted' ORDER BY created_at DESC`,
      [storeId],
    );
    return { items: found.rows.map((r) => this.applicationView(r)) };
  }

  // Stock credit left for new restock orders: the limit less what is owed and what open orders hold.
  async available(db: Db, storeId: string): Promise<number> {
    const stock = await this.live(db, storeId, 'stock');
    if (!stock) return 0;
    const facts = await this.deps.facts(db, storeId, this.now());
    return Math.max(0, Number(stock.approved_kobo) - (await this.owed(db, storeId)) - facts.openStockCreditKobo);
  }

  // Delivered goods on stock credit: the partner pays the distributor and the store owes it.
  async draw(client: PoolClient, input: { storeId: string; amountKobo: number; restockId: string; supplierId: string }): Promise<void> {
    const stock = await this.live(client, input.storeId, 'stock');
    if (!stock) throw failure(409, 'credit_not_available', 'The store has no stock credit');
    const done = await client.query('SELECT 1 FROM credit.draws WHERE restock_id = $1', [input.restockId]);
    if (done.rows[0]) return;
    const paid = await this.deps.partner.payDistributor({ reference: input.restockId, supplierId: input.supplierId, amountKobo: input.amountKobo });
    await client.query(
      `INSERT INTO credit.draws (application_id, store_id, restock_id, supplier_id, amount_kobo, partner_ref, drawn_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [stock.id, input.storeId, input.restockId, input.supplierId, input.amountKobo, paid.partnerRef, this.now()],
    );
    await publishEvent(client, {
      schema: 'credit',
      aggregateType: 'credit_application',
      aggregateId: stock.id,
      eventType: 'credit.drawn',
      payload: { storeId: input.storeId, restockId: input.restockId, amountKobo: input.amountKobo },
    });
  }

  // Before a payout is sent: what it repays, never more than CREDIT_REPAYMENT_MAX_PAYOUT_BPS of it.
  async repayFromPayout(client: PoolClient, input: { storeId: string; payoutLineId: string; payoutKobo: number }): Promise<number> {
    const owed = await this.owed(client, input.storeId);
    const amount = Math.min(owed, Math.floor((input.payoutKobo * CREDIT_REPAYMENT_MAX_PAYOUT_BPS) / 10_000));
    if (amount <= 0) return 0;
    const posted = await this.deps.ledger.post(client, {
      kind: 'credit_repayment',
      idempotencyKey: `credit-repayment:${input.payoutLineId}`,
      entries: [
        { account: { ownerType: 'merchant', ownerId: input.storeId, purpose: 'merchant_payable' }, amountKobo: amount },
        { account: { ownerType: 'partner', purpose: 'cash_at_partner' }, amountKobo: -amount },
      ],
      source: { type: 'payout_line', id: input.payoutLineId },
    });
    await client.query(
      `INSERT INTO credit.payout_repayments (store_id, payout_line_id, amount_kobo, ledger_transaction_id, repaid_at) VALUES ($1, $2, $3, $4, $5)`,
      [input.storeId, input.payoutLineId, amount, posted.transactionId, this.now()],
    );
    return amount;
  }
}
