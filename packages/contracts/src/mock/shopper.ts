import {
  CHECK_IN_DAILY_POINTS,
  CHECK_IN_STREAK_DAILY_POINTS,
  CHECK_IN_STREAK_DAYS,
  MERCHANT_POINTS_DEFAULT_BPS,
  POINT_VALUE_KOBO,
} from '../../../config/params.js';
import { lagosDate } from './fixtures.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';
import { approve } from './sales.js';

// The shopper app's daily check-in, shopping list and inbox, kept per mock state.
type Extra = {
  checkIns: Map<string, number>; // Lagos day -> streak that day
  list: Map<string, number>; // product -> quantity
  readIds: Set<string>;
  paidOrders: Set<string>;
};
const extras = new WeakMap<object, Extra>();
function extra(ctx: Context): Extra {
  let found = extras.get(ctx.state);
  if (!found) {
    found = {
      checkIns: new Map(),
      list: new Map(),
      readIds: new Set(),
      paidOrders: new Set(),
    };
    extras.set(ctx.state, found);
  }
  return found;
}

const DAY_MS = 86_400_000;
const shopperOnly = (ctx: Context) =>
  ctx.user === 'shopper' ? null : error(403, 'forbidden', 'For shoppers');

function checkInState(ctx: Context): S['CheckInState'] {
  const days = extra(ctx).checkIns;
  const today = lagosDate(ctx.now);
  const yesterday = lagosDate(new Date(ctx.now.getTime() - DAY_MS));
  const done = days.get(today);
  const streak = done ?? days.get(yesterday) ?? 0;
  const next = done ?? streak + 1;
  return {
    checkedInToday: done !== undefined,
    streak,
    todayPoints:
      next > CHECK_IN_STREAK_DAYS
        ? CHECK_IN_STREAK_DAILY_POINTS
        : CHECK_IN_DAILY_POINTS,
    lagosDay: today,
  };
}

function shoppingList(ctx: Context): S['ShoppingList'] {
  const items: S['ShoppingListItem'][] = [];
  for (const [productId, quantity] of extra(ctx).list) {
    const product = ctx.state.products.find((p) => p.id === productId);
    if (!product) continue;
    const prices = ctx.state.offers
      .filter((o) => o.product.id === productId && o.stock > 0)
      .map((o) => o.priceKobo);
    const price = prices.length ? Math.min(...prices) : null;
    items.push({
      id: productId,
      productId,
      name: product.name,
      quantity,
      priceKobo: price,
      available: price !== null,
    });
  }
  if (!items.length) return { items, estimate: null };
  const totalKobo = items.reduce(
    (sum, i) => sum + (i.priceKobo ?? 0) * i.quantity,
    0,
  );
  return {
    items,
    estimate: {
      totalKobo,
      points: Math.floor(
        (totalKobo * MERCHANT_POINTS_DEFAULT_BPS) / 10_000 / POINT_VALUE_KOBO,
      ),
    },
  };
}

// The mock's inbox is a receipt for each verified sale, after one sample receipt.
function inbox(ctx: Context): S['Inbox'] {
  const read = extra(ctx).readIds;
  const sample = {
    id: 'msg-sample',
    title: 'Points earned',
    message: 'You earned 120 points at Alhaji Musa Stores.',
    createdAt: new Date(ctx.now.getTime() - 2 * DAY_MS).toISOString(),
    read: read.has('msg-sample'),
  };
  const receipts = ctx.state.sales
    .filter((sale) => sale.status === 'verified' && sale.pointsEarned > 0)
    .map((sale) => {
      const store = ctx.state.stores.find((s) => s.id === sale.storeId);
      return {
        id: `msg-${sale.id}`,
        title: 'Points earned',
        message: `You earned ${sale.pointsEarned} points at ${store?.name ?? 'the shop'}.`,
        createdAt: sale.recordedAt,
        read: read.has(`msg-${sale.id}`),
      };
    })
    .reverse();
  const items = [...receipts, sample];
  return { items, unread: items.filter((i) => !i.read).length };
}

export const shopperHandlers: Record<string, Handler> = {
  getMyCheckIn: (ctx) => shopperOnly(ctx) ?? ok(checkInState(ctx)),

  checkIn: (ctx) => {
    const refused = shopperOnly(ctx);
    if (refused) return refused;
    const before = checkInState(ctx);
    if (before.checkedInToday)
      return error(
        409,
        'already_checked_in',
        'You have checked in today. Come back tomorrow.',
      );
    const streak = before.streak + 1;
    extra(ctx).checkIns.set(before.lagosDay, streak);
    ctx.state.shopper.points += before.todayPoints;
    return {
      status: 201,
      body: { awarded: before.todayPoints, state: checkInState(ctx) },
    };
  },

  listStores: (ctx) => {
    const lat = ctx.query.get('lat');
    const lng = ctx.query.get('lng');
    if (lat === null && lng === null) {
      return ok({
        items: [...ctx.state.stores]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((s) => ({ ...s, distanceM: null })),
      });
    }
    const here = { lat: Number(lat), lng: Number(lng) };
    if (!(Math.abs(here.lat) <= 90 && Math.abs(here.lng) <= 180))
      return error(400, 'invalid_location', 'Give lat and lng');
    const metres = (s: S['Store']) => {
      const rad = Math.PI / 180;
      const h =
        Math.sin(((s.location.lat - here.lat) * rad) / 2) ** 2 +
        Math.cos(here.lat * rad) *
          Math.cos(s.location.lat * rad) *
          Math.sin(((s.location.lng - here.lng) * rad) / 2) ** 2;
      return Math.round(2 * 6_371_008.8 * Math.asin(Math.sqrt(h)));
    };
    const radius = Number(ctx.query.get('radiusM') ?? 3000);
    const items = ctx.state.stores
      .map((s) => ({ ...s, distanceM: metres(s) }))
      .filter((s) => s.distanceM <= radius)
      .sort((a, b) => a.distanceM - b.distanceM);
    return ok({ items });
  },

  getMyShoppingList: (ctx) => shopperOnly(ctx) ?? ok(shoppingList(ctx)),

  setMyShoppingListItem: (ctx) => {
    const refused = shopperOnly(ctx);
    if (refused) return refused;
    const quantity = (ctx.body as { quantity?: unknown } | null)?.quantity;
    if (
      !Number.isInteger(quantity) ||
      (quantity as number) < 0 ||
      (quantity as number) > 999
    ) {
      return error(400, 'invalid_quantity', 'Give a quantity from 0 to 999');
    }
    const { productId } = ctx.params;
    if (!ctx.state.products.some((p) => p.id === productId))
      return error(404, 'not_found', 'No such product');
    if (quantity === 0) extra(ctx).list.delete(productId);
    else extra(ctx).list.set(productId, quantity as number);
    return ok(shoppingList(ctx));
  },

  listMyNotifications: (ctx) => shopperOnly(ctx) ?? ok(inbox(ctx)),

  markMyNotificationsRead: (ctx) => {
    const refused = shopperOnly(ctx);
    if (refused) return refused;
    for (const item of inbox(ctx).items) extra(ctx).readIds.add(item.id);
    return ok({ unread: 0 });
  },

  // A one-time account per order at the shop accounts bank; the digits come from the order ID.
  getOrderPayment: (ctx) => {
    const refused = shopperOnly(ctx);
    if (refused) return refused;
    const order = ctx.state.orders.find((o) => o.id === ctx.params.orderId);
    if (!order) return error(404, 'not_found', 'No such order');
    let n = 0;
    for (const c of order.id) n = (n * 31 + c.charCodeAt(0)) % 1_000_000_000;
    return ok({
      orderId: order.id,
      amountKobo: order.totalKobo,
      bankName: 'Payrep MFB',
      accountNumber: String(8_000_000_000 + n),
      accountName: `CHAPPI ORDER ${order.id.slice(-4).toUpperCase()}`,
      expiresAt: order.acceptBy,
      paid: extra(ctx).paidOrders.has(order.id),
    });
  },

  payOrderWithPoints: (ctx) => {
    const refused = shopperOnly(ctx);
    if (refused) return refused;
    const order = ctx.state.orders.find((o) => o.id === ctx.params.orderId);
    if (!order) return error(404, 'not_found', 'No such order');
    if (order.status === 'cancelled' || extra(ctx).paidOrders.has(order.id))
      return error(409, 'not_payable', 'This order is paid or cancelled');
    const points = Math.ceil(order.totalKobo / POINT_VALUE_KOBO);
    if (ctx.state.shopper.points < points)
      return error(409, 'not_enough_points', 'Not enough points');
    const approval = (ctx.body as { approval?: S['Approval'] } | null)
      ?.approval;
    const denied = approve(ctx, approval);
    if (denied) return denied;
    ctx.state.shopper.points -= points;
    extra(ctx).paidOrders.add(order.id);
    return ok(order);
  },

  // The partner's transfer notice: the mock trusts any signature and marks the order paid.
  receivePaymentCallback: (ctx) => {
    const notice = ctx.body as {
      reference?: string;
      amountKobo?: number;
    } | null;
    const order = ctx.state.orders.find((o) => o.id === notice?.reference);
    if (!order) return error(404, 'not_found', 'No such checkout');
    const first = !extra(ctx).paidOrders.has(order.id);
    extra(ctx).paidOrders.add(order.id);
    return ok({ recorded: first });
  },
};
