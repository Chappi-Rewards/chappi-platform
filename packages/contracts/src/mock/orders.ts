import { lagosDate } from './fixtures.js';
import { noteVerifiedSale } from './fieldwork.js';
import {
  ONLINE_ORDER_COMMISSION_BPS,
  ORDER_ACCEPTANCE_MINUTES,
  POINT_VALUE_KOBO,
} from '../../../config/params.js';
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
type Order = S['Order'];

const commission = (totalKobo: number) =>
  Math.floor((totalKobo * ONLINE_ORDER_COMMISSION_BPS) / 10_000);

// A six-digit code per order, stable so tests and demos can read it back.
const handoverCodeFor = (n: number) => String(((n * 7919) % 900_000) + 100_000);

function offerFor(ctx: Context, storeId: string, productId: string) {
  return ctx.state.offers.find(
    (o) => o.storeId === storeId && o.product.id === productId,
  );
}

function restock(ctx: Context, order: Order): void {
  for (const line of order.lines) {
    const offer = offerFor(ctx, order.storeId, line.productId);
    if (offer) offer.stock += line.quantity;
  }
}

function cancel(ctx: Context, order: Order, reason: S['CancelReason']): void {
  restock(ctx, order);
  order.status = 'cancelled';
  order.cancelReason = reason;
  order.paymentStatus = 'refunded';
}

// An order the store did not accept in time is cancelled and refunded the moment anyone looks.
function settle(ctx: Context, order: Order): Order {
  if (
    order.status === 'placed' &&
    ctx.now.getTime() > Date.parse(order.acceptBy)
  ) {
    cancel(ctx, order, 'not_accepted_in_time');
  }
  return order;
}

// The shopper sees the handover code; the store never does.
function view(ctx: Context, order: Order): Order {
  return ctx.user === 'shopper' ? order : { ...order, handoverCode: null };
}

function findOrder(ctx: Context): Order | null {
  const order = ctx.state.orders.find((o) => o.id === ctx.params.orderId);
  if (!order) return null;
  const mine =
    ctx.user === 'shopper'
      ? order.shopperId === ctx.state.shopper.id
      : ctx.state.me.storeIds.includes(order.storeId);
  return mine ? settle(ctx, order) : null;
}

function storeAction(
  ctx: Context,
  allowed: Order['status'][],
  act: (order: Order) => Reply | null,
): Reply {
  const order = findOrder(ctx);
  if (!order) return error(404, 'not_found', 'No such order');
  if (ctx.user !== 'merchant')
    return error(403, 'forbidden', 'Only the store can do this');
  if (!allowed.includes(order.status))
    return error(409, `order_${order.status}`, `The order is ${order.status}`);
  return act(order) ?? ok(view(ctx, order));
}

export const ordersHandlers: Record<string, Handler> = {
  placeOrder: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Only a shopper can place an order');
    const input = ctx.body as S['NewOrder'] | null;
    if (
      !input ||
      typeof input.clientOrderId !== 'string' ||
      !Array.isArray(input.lines) ||
      !input.lines.length
    ) {
      return error(
        400,
        'invalid_order',
        'An order needs a clientOrderId and at least one line',
      );
    }
    if (input.fulfilment !== 'pickup')
      return error(400, 'invalid_fulfilment', 'Only pickup is available');
    const existing = ctx.state.orders.find(
      (o) => o.clientOrderId === input.clientOrderId,
    );
    if (existing) return ok(view(ctx, settle(ctx, existing)));
    const store = ctx.state.stores.find((s) => s.id === input.storeId);
    if (!store) return error(404, 'not_found', 'No such store');
    const lines: S['SaleLine'][] = [];
    for (const { productId, quantity } of input.lines) {
      const offer = offerFor(ctx, store.id, productId);
      if (!offer)
        return error(
          400,
          'unknown_product',
          `The store has no offer for ${productId}`,
        );
      if (!Number.isInteger(quantity) || quantity < 1)
        return error(400, 'invalid_quantity', 'Quantity must be 1 or more');
      if (offer.stock < quantity)
        return error(
          409,
          'out_of_stock',
          `Only ${offer.stock} left of ${productId}`,
        );
      lines.push({
        productId,
        name: `${offer.product.name} ${offer.product.size}`,
        quantity,
        unitPriceKobo: offer.priceKobo,
        lineTotalKobo: offer.priceKobo * quantity,
      });
    }
    // Stock drops with every order, and comes back if the order is cancelled.
    for (const line of lines)
      offerFor(ctx, store.id, line.productId)!.stock -= line.quantity;
    const n = ctx.state.orders.length + 1;
    const totalKobo = lines.reduce((sum, line) => sum + line.lineTotalKobo, 0);
    const order: Order = {
      id: `order-${n}`,
      clientOrderId: input.clientOrderId,
      storeId: store.id,
      storeName: store.name,
      shopperId: ctx.state.shopper.id,
      lines,
      totalKobo,
      commissionKobo: commission(totalKobo),
      fulfilment: 'pickup',
      status: 'placed',
      paymentStatus: 'held',
      acceptBy: new Date(
        ctx.now.getTime() + ORDER_ACCEPTANCE_MINUTES * MINUTE_MS,
      ).toISOString(),
      handoverCode: handoverCodeFor(n),
      cancelReason: null,
      saleId: null,
      pointsEarned: 0,
      placedAt: ctx.now.toISOString(),
    };
    ctx.state.orders.push(order);
    return ok(order, 201);
  },

  listMyOrders: (ctx) => {
    if (ctx.user !== 'shopper')
      return error(403, 'forbidden', 'Orders here belong to shoppers');
    const mine = ctx.state.orders
      .filter((o) => o.shopperId === ctx.state.shopper.id)
      .map((o) => settle(ctx, o));
    return ok(page([...mine].reverse(), ctx.query));
  },

  listStoreOrders: (ctx) => {
    const { storeId } = ctx.params;
    if (ctx.user !== 'merchant')
      return error(403, 'forbidden', 'Only the store can see its orders');
    if (!ctx.state.stores.some((s) => s.id === storeId))
      return error(404, 'not_found', 'No such store');
    if (!ctx.state.me.storeIds.includes(storeId))
      return error(403, 'forbidden', 'Not your store');
    const status = ctx.query.get('status');
    const orders = ctx.state.orders
      .filter((o) => o.storeId === storeId)
      .map((o) => view(ctx, settle(ctx, o)))
      .filter((o) => !status || o.status === status)
      .reverse();
    return ok(page(orders, ctx.query));
  },

  getOrder: (ctx) => {
    const order = findOrder(ctx);
    return order
      ? ok(view(ctx, order))
      : error(404, 'not_found', 'No such order');
  },

  acceptOrder: (ctx) =>
    storeAction(ctx, ['placed'], (order) => {
      order.status = 'accepted';
      return null;
    }),

  markOrderReady: (ctx) =>
    storeAction(ctx, ['accepted'], (order) => {
      const missing = (ctx.body as S['OrderReady'] | null)
        ?.unavailableProductIds;
      if (!Array.isArray(missing))
        return error(
          400,
          'invalid_ready',
          'List the unavailable products, or none',
        );
      if (missing.some((id) => !order.lines.some((l) => l.productId === id))) {
        return error(
          400,
          'unknown_line',
          'Only products in the order can be unavailable',
        );
      }
      if (missing.length === order.lines.length)
        return error(409, 'nothing_left', 'Cancel the order instead');
      order.lines = order.lines.filter((l) => !missing.includes(l.productId));
      order.totalKobo = order.lines.reduce(
        (sum, line) => sum + line.lineTotalKobo,
        0,
      );
      order.commissionKobo = commission(order.totalKobo);
      order.status = 'ready';
      return null;
    }),

  handOverOrder: (ctx) =>
    storeAction(ctx, ['ready'], (order) => {
      if ((ctx.body as S['HandoverCode'] | null)?.code !== order.handoverCode) {
        return error(400, 'wrong_code', 'The code does not match this order');
      }
      const rate = ctx.state.stores.find(
        (s) => s.id === order.storeId,
      )!.pointsRateBps;
      order.pointsEarned = Math.floor(
        (order.totalKobo * rate) / 10_000 / POINT_VALUE_KOBO,
      );
      const sale: S['Sale'] = {
        id: `sale-${ctx.state.sales.length + 1}`,
        clientSaleId: `order-${order.id}`,
        storeId: order.storeId,
        lines: order.lines,
        totalKobo: order.totalKobo,
        status: 'verified',
        verification: 'order_handover',
        qr: null,
        shopperId: order.shopperId,
        pointsEarned: order.pointsEarned,
        brandPointsEarned: 0,
        pointsRedeemed: 0,
        redeemedKobo: 0,
        amountDueKobo: order.totalKobo,
        recordedAt: ctx.now.toISOString(),
        // Paid through Chappi when the order was placed.
        paymentMethod: null,
        paymentConfirmed: true,
      };
      ctx.state.sales.push(sale);
      applyCampaigns(ctx, sale);
      noteVerifiedSale(ctx.state, sale.storeId, lagosDate(ctx.now));
      ctx.state.shopper.points += order.pointsEarned;
      order.saleId = sale.id;
      order.status = 'handed_over';
      order.paymentStatus = 'released';
      return null;
    }),

  cancelOrder: (ctx) => {
    const order = findOrder(ctx);
    if (!order) return error(404, 'not_found', 'No such order');
    const reason = (ctx.body as S['OrderCancel'] | null)?.reason;
    const reasons: S['CancelReason'][] = [
      'out_of_stock',
      'shop_closed',
      'shopper_request',
      'other',
    ];
    if (!reason || !reasons.includes(reason))
      return error(400, 'invalid_reason', 'Give a cancel reason');
    const open: Order['status'][] =
      ctx.user === 'shopper' ? ['placed'] : ['placed', 'accepted', 'ready'];
    if (!open.includes(order.status))
      return error(
        409,
        `order_${order.status}`,
        `The order is ${order.status}`,
      );
    cancel(ctx, order, reason);
    return ok(view(ctx, order));
  },
};
