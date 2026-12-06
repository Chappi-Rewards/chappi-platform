import { POINT_VALUE_KOBO } from '../../../config/params.js';
import { error, ok, page, type Handler, type S } from './reply.js';
import { approve } from './sales.js';

// Billers and their amount limits come from the aggregator; these are sample values.
export const SAMPLE_BILLERS: S['Biller'][] = [
  {
    id: 'mtn-airtime',
    name: 'MTN airtime',
    kind: 'airtime',
    minKobo: 5_000,
    maxKobo: 5_000_000,
    customerIdFormat: 'phone',
  },
  {
    id: 'airtel-airtime',
    name: 'Airtel airtime',
    kind: 'airtime',
    minKobo: 5_000,
    maxKobo: 5_000_000,
    customerIdFormat: 'phone',
  },
  {
    id: 'glo-airtime',
    name: 'Glo airtime',
    kind: 'airtime',
    minKobo: 5_000,
    maxKobo: 5_000_000,
    customerIdFormat: 'phone',
  },
  {
    id: 'mtn-data',
    name: 'MTN data',
    kind: 'data',
    minKobo: 10_000,
    maxKobo: 5_000_000,
    customerIdFormat: 'phone',
  },
  {
    id: 'aedc',
    name: 'Abuja Electricity (AEDC) prepaid',
    kind: 'electricity',
    minKobo: 100_000,
    maxKobo: 50_000_000,
    customerIdFormat: 'meter',
  },
  {
    id: 'kaedco',
    name: 'Kaduna Electric prepaid',
    kind: 'electricity',
    minKobo: 100_000,
    maxKobo: 50_000_000,
    customerIdFormat: 'meter',
  },
  {
    id: 'kedco',
    name: 'Kano Electricity (KEDCO) prepaid',
    kind: 'electricity',
    minKobo: 100_000,
    maxKobo: 50_000_000,
    customerIdFormat: 'meter',
  },
  {
    id: 'dstv',
    name: 'DStv',
    kind: 'tv',
    minKobo: 100_000,
    maxKobo: 10_000_000,
    customerIdFormat: 'smartcard',
  },
  {
    id: 'gotv',
    name: 'GOtv',
    kind: 'tv',
    minKobo: 100_000,
    maxKobo: 10_000_000,
    customerIdFormat: 'smartcard',
  },
];

const FORMATS: Record<S['Biller']['customerIdFormat'], RegExp> = {
  phone: /^\+234[0-9]{10}$/,
  meter: /^[0-9]{11}$/,
  smartcard: /^[0-9]{10}$/,
};

// In the mock, a customer number ending in 0000 makes the aggregator fail, to show refunds.
const aggregatorFails = (customerId: string) => customerId.endsWith('0000');

export const billsHandlers: Record<string, Handler> = {
  listBillers: (ctx) => {
    const kind = ctx.query.get('kind');
    return ok({
      items: SAMPLE_BILLERS.filter((b) => !kind || b.kind === kind),
    });
  },

  buyBill: (ctx) => {
    const input = ctx.body as S['NewBillPurchase'] | null;
    if (!input || typeof input.clientPurchaseId !== 'string') {
      return error(
        400,
        'invalid_purchase',
        'A purchase needs a clientPurchaseId',
      );
    }
    const expected =
      ctx.user === 'shopper'
        ? 'points'
        : ctx.user === 'merchant'
          ? 'store_payout'
          : null;
    if (!expected)
      return error(403, 'forbidden', 'Only shoppers and stores buy bills');
    const owner =
      ctx.user === 'shopper' ? ctx.state.shopper.id : ctx.state.me.storeIds[0];
    const existing = ctx.state.billPurchases.find(
      (p) =>
        p.owner === owner &&
        p.purchase.clientPurchaseId === input.clientPurchaseId,
    );
    if (existing) return ok(existing.purchase);
    if (input.payWith !== expected)
      return error(400, 'invalid_payment', `Pay with ${expected}`);
    const biller = SAMPLE_BILLERS.find((b) => b.id === input.billerId);
    if (!biller) return error(404, 'not_found', 'No such biller');
    if (
      typeof input.customerId !== 'string' ||
      !FORMATS[biller.customerIdFormat].test(input.customerId)
    ) {
      return error(
        400,
        'invalid_customer',
        `Enter a valid ${biller.customerIdFormat} number`,
      );
    }
    const amount = input.amountKobo;
    if (
      !Number.isInteger(amount) ||
      amount < biller.minKobo ||
      amount > biller.maxKobo ||
      amount % 100 !== 0
    ) {
      return error(
        400,
        'invalid_amount',
        'The amount is outside the biller limits or not whole naira',
      );
    }
    let pointsUsed = 0;
    if (ctx.user === 'shopper') {
      pointsUsed = amount / POINT_VALUE_KOBO;
      if (ctx.state.shopper.points < pointsUsed)
        return error(409, 'not_enough_points', 'Not enough points');
      const refused = approve(ctx, input.approval);
      if (refused) return refused;
    }
    const n = ctx.state.billPurchases.length + 1;
    const failed = aggregatorFails(input.customerId);
    if (!failed)
      ctx.state.shopper.points -= ctx.user === 'shopper' ? pointsUsed : 0;
    const purchase: S['BillPurchase'] = {
      id: `bill-${n}`,
      clientPurchaseId: input.clientPurchaseId,
      billerId: biller.id,
      billerName: biller.name,
      kind: biller.kind,
      customerId: input.customerId,
      amountKobo: amount,
      payWith: input.payWith,
      pointsUsed: failed ? 0 : pointsUsed,
      status: failed ? 'refunded' : 'successful',
      token:
        !failed && biller.kind === 'electricity'
          ? String(48_210_375_916_204_000_000n + BigInt(n))
          : null,
      reference: `CHP-BILL-${String(n).padStart(6, '0')}`,
      createdAt: ctx.now.toISOString(),
    };
    ctx.state.billPurchases.push({ owner, purchase });
    return ok(purchase, 201);
  },

  listBillPurchases: (ctx) => {
    if (ctx.user !== 'shopper' && ctx.user !== 'merchant')
      return ok({ items: [], nextCursor: null });
    const owner =
      ctx.user === 'shopper' ? ctx.state.shopper.id : ctx.state.me.storeIds[0];
    const mine = ctx.state.billPurchases
      .filter((p) => p.owner === owner)
      .map((p) => p.purchase);
    return ok(page(mine.reverse(), ctx.query));
  },
};
