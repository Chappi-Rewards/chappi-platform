import {
  MERCHANT_MONTHLY_FEE_CAP_BPS,
  POINT_VALUE_KOBO,
  REWARDS_FEE_BPS,
} from '../../../config/params.js';
import { repaymentToday } from './credit.js';
import { lagosDate, nextDay } from './fixtures.js';
import {
  error,
  ok,
  page,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

const FEE_KINDS: S['MoneyLine']['kind'][] = [
  'rewards_fee',
  'order_commission',
  'collections_fee',
];
const BANKS: Record<string, string> = {
  '232': 'Sterling Bank',
  '058': 'GTBank',
  '044': 'Access Bank',
  '011': 'First Bank',
  '033': 'UBA',
  '057': 'Zenith Bank',
  '50515': 'Moniepoint MFB',
  '999992': 'OPay',
};

const fee = (kobo: number, bps: number) => Math.floor((kobo * bps) / 10_000);

// Fees for a month stop at MERCHANT_MONTHLY_FEE_CAP_BPS of its sales. Fees already charged earlier
// in the month count first; anything above the cap today comes back as a cap rebate.
export function capRebate(
  monthSalesKobo: number,
  feesEarlierKobo: number,
  feesTodayKobo: number,
): number {
  const cap = fee(monthSalesKobo, MERCHANT_MONTHLY_FEE_CAP_BPS);
  const room = Math.max(0, cap - feesEarlierKobo);
  return Math.max(0, feesTodayKobo - room);
}

function owned(ctx: Context): Reply | null {
  const { storeId } = ctx.params;
  if (ctx.user !== 'merchant')
    return error(403, 'forbidden', 'Only the store can see its money');
  if (!ctx.state.stores.some((s) => s.id === storeId))
    return error(404, 'not_found', 'No such store');
  if (!ctx.state.me.storeIds.includes(storeId))
    return error(403, 'forbidden', 'Not your store');
  return null;
}

const feesOf = (lines: S['MoneyLine'][]) =>
  -lines
    .filter((l) => FEE_KINDS.includes(l.kind))
    .reduce((sum, l) => sum + l.amountKobo, 0);

function monthHistory(ctx: Context, storeId: string) {
  const month = lagosDate(ctx.now).slice(0, 7);
  return ctx.state.payoutHistory.filter(
    (p) => p.storeId === storeId && p.forDate.startsWith(month),
  );
}

// Today's payout, built live from the day's verified sales, handed-over orders and released bonuses.
function today(
  ctx: Context,
  storeId: string,
): S['Payout'] & { salesKobo: number; pointsGiven: number; sales: number } {
  const date = lagosDate(ctx.now);
  const sales = ctx.state.sales.filter(
    (s) =>
      s.storeId === storeId &&
      s.status === 'verified' &&
      lagosDate(new Date(s.recordedAt)) === date,
  );
  const orders = ctx.state.orders.filter(
    (o) => o.storeId === storeId && o.status === 'handed_over',
  );
  const salesKobo = sales.reduce((sum, s) => sum + s.totalKobo, 0);
  const pointsGiven = sales.reduce((sum, s) => sum + s.pointsEarned, 0);
  const redeemed = sales.filter((s) => s.redeemedKobo > 0);
  const released = ctx.state.heldBonuses.filter((b) => b.releaseOn === date);
  const orderTotal = orders.reduce((sum, o) => sum + o.totalKobo, 0);
  // Bills a store sold from its payout today; refunded purchases cost nothing.
  const bills = ctx.state.billPurchases
    .filter((p) => p.owner === storeId && p.purchase.status === 'successful')
    .map((p) => p.purchase)
    .filter((p) => lagosDate(new Date(p.createdAt)) === date);
  const lines: S['MoneyLine'][] = [
    { kind: 'order_payments', amountKobo: orderTotal, count: orders.length },
    {
      kind: 'redemptions',
      amountKobo: redeemed.reduce((sum, s) => sum + s.redeemedKobo, 0),
      count: redeemed.length,
    },
    {
      kind: 'bonuses_released',
      amountKobo: released.reduce((sum, b) => sum + b.amountKobo, 0),
      count: released.length,
    },
    {
      kind: 'rewards_fee',
      amountKobo: -fee(salesKobo, REWARDS_FEE_BPS),
      count: sales.length,
    },
    {
      kind: 'order_commission',
      amountKobo: -orders.reduce((sum, o) => sum + o.commissionKobo, 0),
      count: orders.length,
    },
    {
      kind: 'points_funded',
      amountKobo: -pointsGiven * POINT_VALUE_KOBO,
      count: pointsGiven,
    },
    {
      kind: 'bill_purchases',
      amountKobo: -bills.reduce((sum, b) => sum + b.amountKobo, 0),
      count: bills.length,
    },
  ];
  const history = monthHistory(ctx, storeId);
  const rebate = capRebate(
    history.reduce((sum, p) => sum + p.salesKobo, 0) + salesKobo,
    history.reduce((sum, p) => sum + feesOf(p.lines), 0),
    feesOf(lines),
  );
  lines.push({
    kind: 'cap_rebate',
    amountKobo: rebate,
    count: rebate > 0 ? 1 : 0,
  });
  const moneyIn = lines
    .filter((l) => l.amountKobo > 0)
    .reduce((sum, l) => sum + l.amountKobo, 0);
  const repaid = repaymentToday(ctx.state.credit.owedKobo, moneyIn);
  lines.push({
    kind: 'credit_repayment',
    amountKobo: -repaid,
    count: repaid > 0 ? 1 : 0,
  });
  const shown = lines.filter((l) => l.amountKobo !== 0);
  return {
    id: `payout-${date}`,
    storeId,
    forDate: date,
    payOn: nextDay(date),
    lines: shown,
    netKobo: shown.reduce((sum, l) => sum + l.amountKobo, 0),
    status: 'building',
    bankReference: null,
    paidAt: null,
    salesKobo,
    pointsGiven,
    sales: sales.length,
  };
}

// This month's Chappi sales and the fees charged on them, never above the cap.
export function monthFigures(ctx: Context, storeId: string) {
  const now = today(ctx, storeId);
  const history = monthHistory(ctx, storeId);
  const monthSalesKobo =
    history.reduce((sum, p) => sum + p.salesKobo, 0) + now.salesKobo;
  const monthFeesKobo =
    history.reduce((sum, p) => sum + feesOf(p.lines), 0) +
    feesOf(now.lines) -
    (now.lines.find((l) => l.kind === 'cap_rebate')?.amountKobo ?? 0);
  return {
    monthSalesKobo,
    monthFeesKobo,
    monthFeeCapKobo: fee(monthSalesKobo, MERCHANT_MONTHLY_FEE_CAP_BPS),
  };
}

function publicPayout(p: S['Payout']): S['Payout'] {
  const {
    id,
    storeId,
    forDate,
    payOn,
    lines,
    netKobo,
    status,
    bankReference,
    paidAt,
  } = p;
  return {
    id,
    storeId,
    forDate,
    payOn,
    lines,
    netKobo,
    status,
    bankReference,
    paidAt,
  };
}

export const ledgerHandlers: Record<string, Handler> = {
  listBanks: () =>
    ok({
      items: Object.entries(BANKS).map(([code, name]) => ({ code, name })),
    }),

  getStoreWallet: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const { storeId } = ctx.params;
    const now = today(ctx, storeId);
    const { monthSalesKobo, monthFeesKobo, monthFeeCapKobo } = monthFigures(
      ctx,
      storeId,
    );
    return ok({
      storeId,
      dueKobo: now.netKobo,
      heldBonusKobo: ctx.state.heldBonuses
        .filter((b) => b.releaseOn > now.forDate)
        .reduce((sum, b) => sum + b.amountKobo, 0),
      nextPayoutOn: now.payOn,
      account: ctx.state.payoutAccount,
      todaySalesKobo: now.salesKobo,
      todayVerifiedSales: now.sales,
      todayPointsGiven: now.pointsGiven,
      monthSalesKobo,
      monthFeesKobo,
      monthFeeCapKobo,
    });
  },

  listStorePayouts: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const { storeId } = ctx.params;
    const all = [
      today(ctx, storeId),
      ...ctx.state.payoutHistory.filter((p) => p.storeId === storeId),
    ];
    return ok(page(all.map(publicPayout), ctx.query));
  },

  getPayout: (ctx) => {
    if (ctx.user !== 'merchant')
      return error(404, 'not_found', 'No such payout');
    const storeId = ctx.state.me.storeIds[0];
    const all = [
      today(ctx, storeId),
      ...ctx.state.payoutHistory.filter((p) => p.storeId === storeId),
    ];
    const payout = all.find((p) => p.id === ctx.params.payoutId);
    return payout
      ? ok(publicPayout(payout))
      : error(404, 'not_found', 'No such payout');
  },

  listMonthlyStatements: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const { storeId } = ctx.params;
    const days = [today(ctx, storeId), ...monthHistory(ctx, storeId)];
    const kinds = new Map<S['MoneyLine']['kind'], S['MoneyLine']>();
    for (const line of days.flatMap((d) => d.lines)) {
      const sum = kinds.get(line.kind) ?? {
        kind: line.kind,
        amountKobo: 0,
        count: 0,
      };
      kinds.set(line.kind, {
        kind: line.kind,
        amountKobo: sum.amountKobo + line.amountKobo,
        count: sum.count + line.count,
      });
    }
    const lines = [...kinds.values()];
    const salesKobo = days.reduce((sum, d) => sum + d.salesKobo, 0);
    const feesBeforeCapKobo = feesOf(lines);
    const feeCapKobo = fee(salesKobo, MERCHANT_MONTHLY_FEE_CAP_BPS);
    const month = lagosDate(ctx.now).slice(0, 7);
    const current: S['MonthlyStatement'] = {
      id: `statement-${month}`,
      storeId,
      month,
      lines,
      salesKobo,
      feesBeforeCapKobo,
      feeCapKobo,
      feesChargedKobo: Math.min(feesBeforeCapKobo, feeCapKobo),
      netPaidKobo: lines.reduce((sum, l) => sum + l.amountKobo, 0),
    };
    return ok({ items: [current, ctx.state.lastMonth] });
  },

  setPayoutAccount: (ctx) => {
    const refused = owned(ctx);
    if (refused) return refused;
    const input = ctx.body as S['PayoutAccountInput'] | null;
    const bankName = BANKS[input?.bankCode ?? ''];
    if (!bankName)
      return error(400, 'unknown_bank', 'Choose a bank from the list');
    if (!/^[0-9]{10}$/.test(input?.accountNumber ?? '')) {
      return error(400, 'invalid_account', 'Account numbers have 10 digits');
    }
    // The bank confirms the name on the account; the mock always finds the owner.
    ctx.state.payoutAccount = {
      bankName,
      accountNumberLast4: input!.accountNumber.slice(-4),
      accountName: ctx.state.me.name.toUpperCase(),
    };
    return ok(ctx.state.payoutAccount);
  },
};
