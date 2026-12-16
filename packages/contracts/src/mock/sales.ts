import { noteVerifiedSale } from './fieldwork.js';
import {
  MERCHANT_POINTS_MAX_BPS,
  MERCHANT_POINTS_MIN_BPS,
  NEARBY_DEFAULT_RADIUS_METRES,
  NEARBY_MAX_RADIUS_METRES,
  NEARBY_MIN_RADIUS_METRES,
  OFFER_CONFIRMATION_EXPIRY_DAYS,
  POINT_VALUE_KOBO,
  SALE_QR_EXPIRY_MINUTES,
  TRANSACTION_PIN_LOCK_MINUTES,
  TRANSACTION_PIN_MAX_ATTEMPTS,
} from '../../../config/params.js';
import { SAMPLE_PHONE_CODE, lagosDate } from './fixtures.js';
import { applyCampaigns } from './rewards.js';
import {
  error,
  ok,
  page,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

// Answers already given to offline sync batches, per mock state, so a resent batch gets the same.
const syncAnswers = new WeakMap<object, Map<string, S['SyncResult']>>();

function metresBetween(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
}

function merchantStore(ctx: Context, storeId: string): Reply | null {
  if (ctx.user !== 'merchant')
    return error(403, 'forbidden', 'Only the store can do this');
  if (!ctx.state.stores.some((s) => s.id === storeId))
    return error(404, 'not_found', 'No such store');
  if (!ctx.state.me.storeIds.includes(storeId))
    return error(403, 'forbidden', 'Not your store');
  if (ctx.state.storeProfiles[storeId]?.status === 'suspended') {
    return error(
      403,
      'store_suspended',
      'This store is suspended; contact Chappi support',
    );
  }
  return null;
}

function findSale(ctx: Context): S['Sale'] | undefined {
  return ctx.state.sales.find((s) => s.id === ctx.params.saleId);
}

// Marks a sale verified and reduces stock, as Verification and Offers and stock do.
// Stock never goes below zero.
function verify(
  ctx: Context,
  sale: S['Sale'],
  method: 'qr' | 'phone_code',
  shopperId: string,
): void {
  sale.status = 'verified';
  sale.verification = method;
  sale.shopperId = shopperId;
  sale.qr = null;
  for (const line of sale.lines) {
    const offer = ctx.state.offers.find(
      (o) => o.storeId === sale.storeId && o.product.id === line.productId,
    );
    if (offer) offer.stock = Math.max(0, offer.stock - line.quantity);
  }
  if (shopperId === ctx.state.shopper.id)
    ctx.state.shopper.points += sale.pointsEarned;
  applyCampaigns(ctx, sale);
  noteVerifiedSale(ctx.state, sale.storeId, lagosDate(ctx.now));
}

function masked(phone: string): string {
  return `${phone.slice(0, 7)}****${phone.slice(-3)}`;
}

// Spending points needs the shopper's transaction PIN or a fingerprint checked on the phone.
// Wrong PINs lock spending for TRANSACTION_PIN_LOCK_MINUTES after TRANSACTION_PIN_MAX_ATTEMPTS.
export function approve(
  ctx: Context,
  approval: S['Approval'] | undefined,
): Reply | null {
  const shopper = ctx.state.shopper;
  if (!approval)
    return error(
      400,
      'approval_required',
      'Approve with your PIN or fingerprint',
    );
  if (approval.method !== 'pin') return null;
  if (shopper.lockedUntil > ctx.now.getTime())
    return error(423, 'pin_locked', 'Too many wrong PINs');
  if (approval.pin !== shopper.pin) {
    shopper.failedPins += 1;
    if (shopper.failedPins >= TRANSACTION_PIN_MAX_ATTEMPTS) {
      shopper.failedPins = 0;
      shopper.lockedUntil =
        ctx.now.getTime() + TRANSACTION_PIN_LOCK_MINUTES * MINUTE_MS;
      return error(423, 'pin_locked', 'Too many wrong PINs');
    }
    return error(400, 'wrong_pin', 'The PIN does not match');
  }
  shopper.failedPins = 0;
  return null;
}

export const salesHandlers: Record<string, Handler> = {
  // The shop's own price and stock for a catalogue product. A product the shop has just sent for
  // review can be sold straight away; saving confirms the offer, so it is not hidden as stale.
  setStoreOffer: (ctx) => {
    const { storeId, productId } = ctx.params;
    const refused = merchantStore(ctx, storeId);
    if (refused) return refused;
    const product = ctx.state.products.find((p) => p.id === productId);
    if (!product) return error(404, 'not_found', 'No such catalogue product');
    const { priceKobo, stock } = (ctx.body ?? {}) as Partial<
      S['StoreOfferInput']
    >;
    if (
      !Number.isInteger(priceKobo) ||
      priceKobo! < 1 ||
      !Number.isInteger(stock) ||
      stock! < 0
    )
      return error(
        400,
        'invalid_offer',
        'Give a price above zero and a stock of 0 or more, in whole kobo and units',
      );
    let offer = ctx.state.offers.find(
      (o) => o.storeId === storeId && o.product.id === productId,
    );
    if (!offer) {
      offer = {
        storeId,
        product,
        priceKobo: priceKobo!,
        stock: stock!,
        lastConfirmedAt: '',
        hidden: false,
      };
      ctx.state.offers.push(offer);
    }
    offer.priceKobo = priceKobo!;
    offer.stock = stock!;
    offer.lastConfirmedAt = ctx.now.toISOString();
    offer.hidden = false;
    offer.version = (offer.version ?? 0) + 1;
    return ok(offer);
  },

  setStorePointsRate: (ctx) => {
    const { storeId } = ctx.params;
    const refused = merchantStore(ctx, storeId);
    if (refused) return refused;
    const rate = (ctx.body as S['PointsRate'] | null)?.pointsRateBps;
    if (
      !Number.isInteger(rate) ||
      (rate as number) < MERCHANT_POINTS_MIN_BPS ||
      (rate as number) > MERCHANT_POINTS_MAX_BPS
    )
      return error(400, 'invalid_rate', 'The points rate is out of range');
    const store = ctx.state.stores.find((s) => s.id === storeId);
    if (!store) return error(404, 'not_found', 'No such store');
    store.pointsRateBps = rate as number;
    return ok(store);
  },

  // Nearest first, then cheapest; equal distance and price rank equally whatever the store type.
  listNearbyOffers: ({ state, params, query, now }) => {
    const lat = Number(query.get('lat'));
    const lng = Number(query.get('lng'));
    if (
      query.get('lat') === null ||
      query.get('lng') === null ||
      !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
    )
      return error(400, 'invalid_location', 'Give lat and lng');
    const radius = Number(
      query.get('radiusM') ?? String(NEARBY_DEFAULT_RADIUS_METRES),
    );
    if (
      !(
        radius >= NEARBY_MIN_RADIUS_METRES && radius <= NEARBY_MAX_RADIUS_METRES
      )
    )
      return error(400, 'invalid_radius', 'The radius is out of range');
    const limit = Math.min(50, Math.max(1, Number(query.get('limit') ?? 20)));
    const fresh = OFFER_CONFIRMATION_EXPIRY_DAYS * DAY_MS;
    const found = state.offers
      .filter(
        (o) =>
          o.product.id === params.productId &&
          o.stock > 0 &&
          now.getTime() - Date.parse(o.lastConfirmedAt) <= fresh,
      )
      .flatMap((o) => {
        const store = state.stores.find((s) => s.id === o.storeId);
        if (!store) return [];
        const distanceM = Math.round(
          metresBetween({ lat, lng }, store.location),
        );
        return distanceM <= radius
          ? [{ store, priceKobo: o.priceKobo, stock: o.stock, distanceM }]
          : [];
      })
      .sort((a, b) => a.distanceM - b.distanceM || a.priceKobo - b.priceKobo);
    let rank = 0;
    const items = found.map((n, i) => {
      const prev = found[i - 1];
      if (
        !prev ||
        prev.distanceM !== n.distanceM ||
        prev.priceKobo !== n.priceKobo
      )
        rank += 1;
      return { ...n, rank };
    });
    return ok({ items: items.slice(0, limit) });
  },

  syncStoreOffers: (ctx) => {
    const { storeId } = ctx.params;
    const refused = merchantStore(ctx, storeId);
    if (refused) return refused;
    const batch = (ctx.body ?? {}) as Partial<S['SyncBatch']>;
    if (
      typeof batch.clientBatchId !== 'string' ||
      !Array.isArray(batch.changes) ||
      batch.changes.some(
        (c) =>
          typeof c?.clientId !== 'string' ||
          !Number.isInteger(c.priceKobo) ||
          c.priceKobo < 1 ||
          !Number.isInteger(c.stock) ||
          c.stock < 0,
      )
    )
      return error(
        400,
        'invalid_batch',
        'A batch has a clientBatchId and changes',
      );
    const answers = syncAnswers.get(ctx.state) ?? new Map();
    syncAnswers.set(ctx.state, answers);
    const key = `${storeId}/${batch.clientBatchId}`;
    const earlier = answers.get(key);
    if (earlier) return ok(earlier);
    const result: S['SyncResult'] = {
      clientBatchId: batch.clientBatchId,
      applied: [],
      conflicts: [],
    };
    for (const change of batch.changes) {
      const product = ctx.state.products.find((p) => p.id === change.productId);
      let offer = ctx.state.offers.find(
        (o) => o.storeId === storeId && o.product.id === change.productId,
      );
      const seen = offer ? (offer.version ?? 1) : null;
      if (seen !== change.knownVersion) {
        result.conflicts.push({
          clientId: change.clientId,
          productId: change.productId,
          reason: 'changed_since',
          current: offer ?? null,
        });
        continue;
      }
      if (!product) {
        result.conflicts.push({
          clientId: change.clientId,
          productId: change.productId,
          reason: 'no_product',
          current: null,
        });
        continue;
      }
      if (!offer) {
        offer = {
          storeId,
          product,
          priceKobo: 0,
          stock: 0,
          lastConfirmedAt: '',
          hidden: false,
          version: 0,
        };
        ctx.state.offers.push(offer);
      }
      offer.priceKobo = change.priceKobo;
      offer.stock = change.stock;
      offer.lastConfirmedAt = ctx.now.toISOString();
      offer.hidden = false;
      offer.version = (offer.version ?? 1) + 1;
      result.applied.push(change.clientId);
    }
    answers.set(key, result);
    return ok(result);
  },

  createSale: (ctx) => {
    const { storeId } = ctx.params;
    const refused = merchantStore(ctx, storeId);
    if (refused) return refused;
    const input = ctx.body as S['NewSale'];
    if (
      !input ||
      typeof input.clientSaleId !== 'string' ||
      !Array.isArray(input.lines) ||
      input.lines.length === 0
    ) {
      return error(
        400,
        'invalid_sale',
        'A sale needs a clientSaleId and at least one line',
      );
    }
    if (
      input.paymentMethod !== undefined &&
      !['cash', 'pos', 'transfer'].includes(input.paymentMethod)
    )
      return error(400, 'invalid_payment', 'Paid by cash, POS or transfer');
    const existing = ctx.state.sales.find(
      (s) => s.storeId === storeId && s.clientSaleId === input.clientSaleId,
    );
    if (existing) return ok(existing);
    const lines: S['SaleLine'][] = [];
    for (const { productId, quantity } of input.lines) {
      const offer = ctx.state.offers.find(
        (o) => o.storeId === storeId && o.product.id === productId,
      );
      if (!offer)
        return error(
          400,
          'unknown_product',
          `The store has no offer for ${productId}`,
        );
      if (!Number.isInteger(quantity) || quantity < 1)
        return error(400, 'invalid_quantity', 'Quantity must be 1 or more');
      lines.push({
        productId,
        name: `${offer.product.name} ${offer.product.size}`,
        quantity,
        unitPriceKobo: offer.priceKobo,
        lineTotalKobo: offer.priceKobo * quantity,
      });
    }
    const totalKobo = lines.reduce((sum, line) => sum + line.lineTotalKobo, 0);
    const rate = ctx.state.stores.find((s) => s.id === storeId)!.pointsRateBps;
    const id = `sale-${ctx.state.sales.length + 1}`;
    const sale: S['Sale'] = {
      id,
      clientSaleId: input.clientSaleId,
      storeId,
      lines,
      totalKobo,
      status: 'pending',
      verification: null,
      qr: {
        token: `qr-${id}`,
        expiresAt: new Date(
          ctx.now.getTime() + SALE_QR_EXPIRY_MINUTES * MINUTE_MS,
        ).toISOString(),
      },
      shopperId: null,
      pointsEarned: Math.floor((totalKobo * rate) / 10_000 / POINT_VALUE_KOBO),
      brandPointsEarned: 0,
      pointsRedeemed: 0,
      redeemedKobo: 0,
      amountDueKobo: totalKobo,
      recordedAt: input.recordedAt ?? ctx.now.toISOString(),
      paymentMethod: input.paymentMethod ?? null,
      paymentConfirmed: false,
    };
    ctx.state.sales.push(sale);
    return ok(sale, 201);
  },

  listStoreSales: (ctx) => {
    const refused = merchantStore(ctx, ctx.params.storeId);
    if (refused) return refused;
    const sales = ctx.state.sales
      .filter((s) => s.storeId === ctx.params.storeId)
      .sort(
        (a, b) =>
          b.recordedAt.localeCompare(a.recordedAt) || b.id.localeCompare(a.id),
      );
    return ok(page(sales, ctx.query));
  },

  getSale: (ctx) => {
    const sale = findSale(ctx);
    const visible =
      sale &&
      (ctx.user === 'merchant'
        ? ctx.state.me.storeIds.includes(sale.storeId)
        : sale.shopperId === ctx.state.shopper.id);
    return visible ? ok(sale) : error(404, 'not_found', 'No such sale');
  },

  sendSalePhoneCode: (ctx) => {
    const sale = findSale(ctx);
    if (!sale) return error(404, 'not_found', 'No such sale');
    const refused = merchantStore(ctx, sale.storeId);
    if (refused) return refused;
    if (sale.status !== 'pending')
      return error(409, 'not_pending', 'This sale is already settled');
    const phone = (ctx.body as S['PhoneCodeRequest'] | null)?.phone;
    if (typeof phone !== 'string' || !/^\+234[0-9]{10}$/.test(phone)) {
      return error(400, 'invalid_phone', 'Use a Nigerian number in +234 form');
    }
    ctx.state.phoneCodes.set(sale.id, phone);
    return ok({ sentTo: masked(phone), expiresAt: sale.qr!.expiresAt });
  },

  confirmSalePhoneCode: (ctx) => {
    const sale = findSale(ctx);
    if (!sale) return error(404, 'not_found', 'No such sale');
    const refused = merchantStore(ctx, sale.storeId);
    if (refused) return refused;
    const phone = ctx.state.phoneCodes.get(sale.id);
    if (sale.status !== 'pending' || !phone)
      return error(409, 'no_code_sent', 'Send a code first');
    if (
      (ctx.body as S['PhoneCodeConfirm'] | null)?.code !== SAMPLE_PHONE_CODE
    ) {
      return error(400, 'wrong_code', 'The code does not match');
    }
    const shopper =
      ctx.state.shopper.phone === phone
        ? ctx.state.shopper.id
        : `u-phone-${phone.slice(-4)}`;
    verify(ctx, sale, 'phone_code', shopper);
    ctx.state.phoneCodes.delete(sale.id);
    return ok(sale);
  },

  claimSale: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Only a shopper can claim a sale');
    const claim = ctx.body as S['SaleClaim'] | null;
    if (
      !claim ||
      typeof claim.token !== 'string' ||
      typeof claim.payWithPoints !== 'boolean'
    ) {
      return error(
        400,
        'invalid_claim',
        'A claim needs the QR token and payWithPoints',
      );
    }
    const sale = ctx.state.sales.find(
      (s) => s.qr?.token === claim.token || `qr-${s.id}` === claim.token,
    );
    if (!sale) return error(404, 'not_found', 'No sale for this QR');
    if (sale.status !== 'pending')
      return error(409, 'already_claimed', 'This QR has been used');
    if (ctx.now.getTime() > Date.parse(sale.qr!.expiresAt))
      return error(410, 'expired', 'This QR has expired');
    const shopper = ctx.state.shopper;
    if (claim.payWithPoints) {
      const refused = approve(ctx, claim.approval);
      if (refused) return refused;
      const used = Math.min(
        shopper.points,
        Math.floor(sale.totalKobo / POINT_VALUE_KOBO),
      );
      shopper.points -= used;
      sale.pointsRedeemed = used;
      sale.redeemedKobo = used * POINT_VALUE_KOBO;
      sale.amountDueKobo = sale.totalKobo - sale.redeemedKobo;
      // Points are earned only on the part paid in cash (docs/spec/flows/redemption.md, step 4).
      const rate = ctx.state.stores.find(
        (st) => st.id === sale.storeId,
      )!.pointsRateBps;
      sale.pointsEarned = Math.floor(
        (sale.amountDueKobo * rate) / 10_000 / POINT_VALUE_KOBO,
      );
    }
    verify(ctx, sale, 'qr', shopper.id);
    return ok(sale);
  },

  getMyPoints: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Points belong to shoppers');
    const { points } = ctx.state.shopper;
    return ok({ points, valueKobo: points * POINT_VALUE_KOBO });
  },

  // The mock's activity is its verified sales: points earned and points spent on each.
  listMyPointsHistory: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Points belong to shoppers');
    const items = ctx.state.sales
      .filter((sale) => sale.status === 'verified')
      .flatMap((sale) => [
        ...(sale.pointsEarned + sale.brandPointsEarned > 0
          ? [
              {
                id: `${sale.id}-earned`,
                points: sale.pointsEarned + sale.brandPointsEarned,
                kind: 'sale_rewards',
                description: 'Points earned on a purchase',
                storeId: sale.storeId,
                at: sale.recordedAt,
              },
            ]
          : []),
        ...(sale.pointsRedeemed > 0
          ? [
              {
                id: `${sale.id}-spent`,
                points: -sale.pointsRedeemed,
                kind: 'redemption',
                description: 'Points spent at a shop',
                storeId: sale.storeId,
                at: sale.recordedAt,
              },
            ]
          : []),
      ])
      .reverse();
    return ok({ items, nextCursor: null });
  },
};
