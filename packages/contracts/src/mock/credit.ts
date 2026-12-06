import {
  GROWTH_CREDIT_MAX_KOBO,
  GROWTH_CREDIT_MAX_MONTHS_OF_SALES,
  GROWTH_CREDIT_MAX_TERM_MONTHS,
  CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
  MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS,
  PARTNER_STORE_MAX_FRAUD_FLAG_BPS,
  PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
  PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
  PARTNER_STORE_MIN_MONTHS,
  PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS,
} from '../../../config/params.js';
import type { Seed } from './fixtures.js';
import {
  error,
  ok,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

// The store's history as the Credit rail sees it. Sample values for Alhaji Musa Stores.
export interface CreditState {
  consentGiven: boolean;
  averageWeeklyPurchasesKobo: number;
  monthsOnChappi: number;
  verifiedSaleEveryWeek: boolean;
  averageMonthlySalesKobo: number;
  averageMonthlyRedemptions: number;
  fraudFlagBps: number;
  orderAcceptanceBps: number;
  stockChecksOnTime: boolean;
  missedRepayment: boolean;
  partnerApproved: boolean;
  owedKobo: number;
  applications: S['CreditApplication'][];
}

export function sampleCredit(partnerStore: boolean): CreditState {
  return {
    consentGiven: false,
    averageWeeklyPurchasesKobo: 42_000_000,
    monthsOnChappi: partnerStore ? 8 : 4,
    verifiedSaleEveryWeek: true,
    averageMonthlySalesKobo: 342_000_000,
    averageMonthlyRedemptions: partnerStore ? 140 : 52,
    fraudFlagBps: 40,
    orderAcceptanceBps: 9700,
    stockChecksOnTime: true,
    missedRepayment: false,
    partnerApproved: partnerStore,
    owedKobo: 0,
    applications: [],
  };
}

function rules(c: CreditState): S['PartnerStoreRule'][] {
  const flag = (
    rule: S['PartnerStoreRule']['rule'],
    ok: boolean,
  ): S['PartnerStoreRule'] => ({
    rule,
    met: ok,
    current: ok ? 1 : 0,
    target: 1,
  });
  return [
    {
      rule: 'months_on_chappi',
      met: c.monthsOnChappi >= PARTNER_STORE_MIN_MONTHS,
      current: c.monthsOnChappi,
      target: PARTNER_STORE_MIN_MONTHS,
    },
    flag('verified_sale_every_week', c.verifiedSaleEveryWeek),
    {
      rule: 'average_monthly_sales',
      met:
        c.averageMonthlySalesKobo >=
        PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
      current: c.averageMonthlySalesKobo,
      target: PARTNER_STORE_MIN_AVERAGE_MONTHLY_SALES_KOBO,
    },
    {
      rule: 'average_monthly_redemptions',
      met:
        c.averageMonthlyRedemptions >=
        PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
      current: c.averageMonthlyRedemptions,
      target: PARTNER_STORE_MIN_AVERAGE_MONTHLY_REDEMPTIONS,
    },
    {
      rule: 'fraud_flag_rate',
      met: c.fraudFlagBps < PARTNER_STORE_MAX_FRAUD_FLAG_BPS,
      current: c.fraudFlagBps,
      target: PARTNER_STORE_MAX_FRAUD_FLAG_BPS,
    },
    {
      rule: 'order_acceptance_rate',
      met: c.orderAcceptanceBps >= PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS,
      current: c.orderAcceptanceBps,
      target: PARTNER_STORE_MIN_ORDER_ACCEPTANCE_BPS,
    },
    flag('stock_checks_on_time', c.stockChecksOnTime),
    flag('no_missed_repayment', !c.missedRepayment),
  ];
}

function partnerStatus(c: CreditState): S['PartnerStoreStatus'] {
  const list = rules(c);
  const status = c.partnerApproved
    ? 'partner_store'
    : list.every((r) => r.met)
      ? 'awaiting_approval'
      : 'not_qualified';
  return { status, rules: list };
}

export const stockCreditLimit = (c: CreditState) =>
  c.averageWeeklyPurchasesKobo * MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS;
export const growthCreditLimit = (c: CreditState) =>
  Math.min(
    c.averageMonthlySalesKobo * GROWTH_CREDIT_MAX_MONTHS_OF_SALES,
    GROWTH_CREDIT_MAX_KOBO,
  );

const latest = (c: CreditState, type: 'stock' | 'growth') =>
  c.applications
    .filter((a) => a.type === type && a.status === 'approved')
    .at(-1);

// Stock credit in use: restock orders on credit that are open or delivered and not yet repaid.
export function stockCreditUsed(state: Seed, storeId: string): number {
  const open = state.restockOrders
    .filter(
      (o) =>
        o.storeId === storeId &&
        o.payment === 'stock_credit' &&
        (o.status === 'placed' || o.status === 'accepted'),
    )
    .reduce((sum, o) => sum + o.totalKobo, 0);
  return open + state.credit.owedKobo;
}

export function stockCreditAvailable(state: Seed, storeId: string): number {
  return latest(state.credit, 'stock')
    ? stockCreditLimit(state.credit) - stockCreditUsed(state, storeId)
    : 0;
}

// What today's payout repays: what is owed, but never more than the cap share of the money in.
export function repaymentToday(owedKobo: number, moneyInKobo: number): number {
  return Math.min(
    owedKobo,
    Math.floor(
      (Math.max(0, moneyInKobo) * CREDIT_REPAYMENT_MAX_PAYOUT_BPS) / 10_000,
    ),
  );
}

function owned(ctx: Context): Reply | null {
  const { storeId } = ctx.params;
  if (ctx.user !== 'merchant')
    return error(403, 'forbidden', 'Only the store can see its credit');
  if (!ctx.state.stores.some((s) => s.id === storeId))
    return error(404, 'not_found', 'No such store');
  if (!ctx.state.me.storeIds.includes(storeId))
    return error(403, 'forbidden', 'Not your store');
  return null;
}

export const creditHandlers: Record<string, Handler> = {
  getStoreCredit: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const c = ctx.state.credit;
    const stock = latest(c, 'stock');
    const growth = latest(c, 'growth');
    const partner = partnerStatus(c);
    return ok({
      storeId: ctx.params.storeId,
      consentGiven: c.consentGiven,
      stockCredit: {
        status: stock ? 'approved' : 'not_applied',
        product: stock?.product ?? null,
        limitKobo: stock?.limitKobo ?? null,
        usedKobo: stock ? stockCreditUsed(ctx.state, ctx.params.storeId) : 0,
      },
      growthCredit: {
        status: growth
          ? 'approved'
          : partner.status === 'partner_store'
            ? 'not_applied'
            : 'not_eligible',
        product: growth?.product ?? null,
        limitKobo:
          growth?.limitKobo ??
          (partner.status === 'partner_store' ? growthCreditLimit(c) : null),
        usedKobo: growth?.limitKobo ?? 0,
      },
      owedKobo: c.owedKobo,
      repaymentCapBps: CREDIT_REPAYMENT_MAX_PAYOUT_BPS,
      partnerStore: partner,
    });
  },

  applyForCredit: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const input = ctx.body as S['NewCreditApplication'] | null;
    const c = ctx.state.credit;
    if (!input || (input.type !== 'stock' && input.type !== 'growth')) {
      return error(400, 'invalid_application', 'Choose stock or growth credit');
    }
    if (input.product !== 'conventional' && input.product !== 'non_interest') {
      return error(
        400,
        'invalid_product',
        'Choose conventional or non-interest',
      );
    }
    if (input.consentToShareSalesHistory !== true) {
      return error(
        400,
        'consent_required',
        'The finance partner needs consent to see your Chappi sales history',
      );
    }
    c.consentGiven = true;
    const base = {
      id: `credit-${c.applications.length + 1}`,
      storeId: ctx.params.storeId,
      type: input.type,
      product: input.product,
      decidedAt: ctx.now.toISOString(),
    };
    let decided: S['CreditApplication'];
    if (input.type === 'stock') {
      if (latest(c, 'stock'))
        return error(
          409,
          'already_approved',
          'Stock credit is already approved',
        );
      decided = c.missedRepayment
        ? {
            ...base,
            status: 'declined',
            limitKobo: null,
            termMonths: null,
            supplierId: null,
            declineReason: 'missed_repayment',
          }
        : {
            ...base,
            status: 'approved',
            limitKobo: stockCreditLimit(c),
            termMonths: null,
            supplierId: null,
            declineReason: null,
          };
    } else {
      if (partnerStatus(c).status !== 'partner_store') {
        return error(
          409,
          'not_partner_store',
          'Growth credit is for Chappi Partner Stores',
        );
      }
      const supplier = ctx.state.suppliers.find(
        (s) =>
          s.id === input.supplierId && s.storeIds.includes(ctx.params.storeId),
      );
      if (!supplier)
        return error(
          400,
          'supplier_required',
          'Growth credit is paid to an approved supplier',
        );
      if (!Number.isInteger(input.requestedKobo) || input.requestedKobo! < 1) {
        return error(400, 'amount_required', 'Say how much you need');
      }
      const limit = growthCreditLimit(c);
      decided =
        input.requestedKobo! > limit
          ? {
              ...base,
              status: 'declined',
              limitKobo: limit,
              termMonths: null,
              supplierId: supplier.id,
              declineReason: 'above_limit',
            }
          : {
              ...base,
              status: 'approved',
              limitKobo: input.requestedKobo!,
              termMonths: GROWTH_CREDIT_MAX_TERM_MONTHS,
              supplierId: supplier.id,
              declineReason: null,
            };
    }
    c.applications.push(decided);
    return ok(decided, 201);
  },

  listCreditApplications: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    return ok({ items: [...ctx.state.credit.applications].reverse() });
  },
};
