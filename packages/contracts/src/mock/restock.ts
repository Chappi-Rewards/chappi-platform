import { RESTOCK_ROUTING_FEE_BPS } from '../../../config/params.js';
import { stockCreditAvailable } from './credit.js';
import { lagosDate } from './fixtures.js';
import {
  error,
  ok,
  page,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

type RestockOrder = S['RestockOrder'];

function storeOwned(ctx: Context, storeId: string): Reply | null {
  if (ctx.user !== 'merchant')
    return error(403, 'forbidden', 'Only the store can do this');
  if (!ctx.state.stores.some((s) => s.id === storeId))
    return error(404, 'not_found', 'No such store');
  if (!ctx.state.me.storeIds.includes(storeId))
    return error(403, 'forbidden', 'Not your store');
  return null;
}

// A distributor sees only its own orders and figures, never another distributor's.
function visible(ctx: Context, order: RestockOrder): boolean {
  if (ctx.user === 'merchant')
    return ctx.state.me.storeIds.includes(order.storeId);
  if (ctx.user === 'distributor')
    return order.supplierId === ctx.state.distributor.supplierId;
  return false;
}

function findOrder(ctx: Context): RestockOrder | null {
  const order = ctx.state.restockOrders.find(
    (o) => o.id === ctx.params.restockOrderId,
  );
  return order && visible(ctx, order) ? order : null;
}

function distributorAction(
  ctx: Context,
  act: (order: RestockOrder) => Reply | null,
  from: RestockOrder['status'] = 'placed',
): Reply {
  const order = findOrder(ctx);
  if (!order) return error(404, 'not_found', 'No such restock order');
  if (ctx.user !== 'distributor')
    return error(403, 'forbidden', 'Only the distributor can do this');
  if (order.status !== from)
    return error(
      409,
      `restock_${order.status}`,
      `The order is ${order.status}`,
    );
  return act(order) ?? ok(order);
}

const byStatus = (ctx: Context) => (o: RestockOrder) =>
  !ctx.query.get('status') || o.status === ctx.query.get('status');

export const restockHandlers: Record<string, Handler> = {
  listStoreSuppliers: (ctx) => {
    const refused = storeOwned(ctx, ctx.params.storeId);
    if (refused) return refused;
    const items = ctx.state.suppliers
      .filter((s) => s.storeIds.includes(ctx.params.storeId))
      .map(({ id, name, categories, areas }) => ({
        id,
        name,
        categories,
        areas,
      }));
    return ok({ items });
  },

  listSupplierOffers: (ctx) => {
    if (!ctx.state.suppliers.some((s) => s.id === ctx.params.supplierId)) {
      return error(404, 'not_found', 'No such distributor');
    }
    return ok({
      items: ctx.state.supplierOffers.filter(
        (o) => o.supplierId === ctx.params.supplierId,
      ),
    });
  },

  placeRestockOrder: (ctx) => {
    const { storeId } = ctx.params;
    const refused = storeOwned(ctx, storeId);
    if (refused) return refused;
    const input = ctx.body as S['NewRestockOrder'] | null;
    if (
      !input ||
      typeof input.clientOrderId !== 'string' ||
      !Array.isArray(input.lines) ||
      !input.lines.length
    ) {
      return error(
        400,
        'invalid_order',
        'A restock order needs a clientOrderId and at least one line',
      );
    }
    if (
      input.payment !== 'pay_on_delivery' &&
      input.payment !== 'stock_credit'
    ) {
      return error(
        400,
        'invalid_payment',
        'Pay on delivery or with stock credit',
      );
    }
    const existing = ctx.state.restockOrders.find(
      (o) => o.storeId === storeId && o.clientOrderId === input.clientOrderId,
    );
    if (existing) return ok(existing);
    const supplier = ctx.state.suppliers.find(
      (s) => s.id === input.supplierId && s.storeIds.includes(storeId),
    );
    if (!supplier)
      return error(
        404,
        'not_found',
        'This distributor does not serve the store',
      );
    const lines: S['RestockLine'][] = [];
    for (const { productId, quantity } of input.lines) {
      const offer = ctx.state.supplierOffers.find(
        (o) => o.supplierId === supplier.id && o.product.id === productId,
      );
      if (!offer)
        return error(
          400,
          'unknown_product',
          `${supplier.name} does not carry ${productId}`,
        );
      if (!Number.isInteger(quantity) || quantity < offer.minimumQuantity) {
        return error(
          400,
          'below_minimum',
          `Order at least ${offer.minimumQuantity} of ${productId}`,
        );
      }
      lines.push({
        productId,
        name: `${offer.product.name} ${offer.product.size}`,
        quantity,
        unitPriceKobo: offer.priceKobo,
        lineTotalKobo: offer.priceKobo * quantity,
        receivedQuantity: null,
      });
    }
    const totalKobo = lines.reduce((sum, line) => sum + line.lineTotalKobo, 0);
    if (
      input.payment === 'stock_credit' &&
      stockCreditAvailable(ctx.state, storeId) < totalKobo
    ) {
      return error(
        409,
        'credit_not_available',
        'Not enough stock credit for this order',
      );
    }
    const order: RestockOrder = {
      id: `restock-${ctx.state.restockOrders.length + 1}`,
      clientOrderId: input.clientOrderId,
      storeId,
      storeName: ctx.state.stores.find((s) => s.id === storeId)!.name,
      supplierId: supplier.id,
      supplierName: supplier.name,
      lines,
      totalKobo,
      payment: input.payment,
      status: 'placed',
      deliveryWindow: null,
      declineReason: null,
      deliveredKobo: null,
      routingFeeKobo: null,
      supplierNetKobo: null,
      placedAt: ctx.now.toISOString(),
    };
    ctx.state.restockOrders.push(order);
    return ok(order, 201);
  },

  listStoreRestockOrders: (ctx) => {
    const refused = storeOwned(ctx, ctx.params.storeId);
    if (refused) return refused;
    const orders = ctx.state.restockOrders
      .filter((o) => o.storeId === ctx.params.storeId)
      .filter(byStatus(ctx));
    return ok(page([...orders].reverse(), ctx.query));
  },

  listSupplierRestockOrders: (ctx) => {
    if (!ctx.state.suppliers.some((s) => s.id === ctx.params.supplierId)) {
      return error(404, 'not_found', 'No such distributor');
    }
    if (
      ctx.user !== 'distributor' ||
      ctx.state.distributor.supplierId !== ctx.params.supplierId
    ) {
      return error(
        403,
        'forbidden',
        'Only this distributor can see its orders',
      );
    }
    const orders = ctx.state.restockOrders
      .filter((o) => o.supplierId === ctx.params.supplierId)
      .filter(byStatus(ctx));
    return ok(page([...orders].reverse(), ctx.query));
  },

  getRestockOrder: (ctx) => {
    const order = findOrder(ctx);
    return order ? ok(order) : error(404, 'not_found', 'No such restock order');
  },

  acceptRestockOrder: (ctx) =>
    distributorAction(ctx, (order) => {
      const window = ctx.body as S['DeliveryWindow'] | null;
      const from = Date.parse(window?.from ?? '');
      const to = Date.parse(window?.to ?? '');
      if (
        Number.isNaN(from) ||
        Number.isNaN(to) ||
        to <= from ||
        from < ctx.now.getTime()
      ) {
        return error(
          400,
          'invalid_window',
          'The delivery window must be in the future and end after it starts',
        );
      }
      order.deliveryWindow = {
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
      };
      order.status = 'accepted';
      return null;
    }),

  declineRestockOrder: (ctx) =>
    distributorAction(ctx, (order) => {
      const reason = (ctx.body as S['RestockDecline'] | null)?.reason;
      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return error(400, 'invalid_reason', 'Tell the store why');
      }
      order.declineReason = reason.trim();
      order.status = 'declined';
      return null;
    }),

  dispatchRestockOrder: (ctx) =>
    distributorAction(
      ctx,
      (order) => {
        order.status = 'dispatched';
        return null;
      },
      'accepted',
    ),

  confirmRestockDelivery: (ctx) => {
    const order = findOrder(ctx);
    if (!order) return error(404, 'not_found', 'No such restock order');
    if (ctx.user !== 'merchant')
      return error(403, 'forbidden', 'Only the store confirms delivery');
    if (order.status !== 'accepted' && order.status !== 'dispatched')
      return error(
        409,
        `restock_${order.status}`,
        `The order is ${order.status}`,
      );
    const received = (ctx.body as S['DeliveryConfirmation'] | null)?.lines;
    if (!Array.isArray(received) || received.length !== order.lines.length) {
      return error(
        400,
        'invalid_confirmation',
        'Confirm every line of the order',
      );
    }
    for (const line of order.lines) {
      const count = received.find(
        (r) => r.productId === line.productId,
      )?.receivedQuantity;
      if (!Number.isInteger(count) || count! < 0 || count! > line.quantity) {
        return error(
          400,
          'invalid_quantity',
          `Received quantity for ${line.productId} must be 0 to ${line.quantity}`,
        );
      }
    }
    for (const line of order.lines) {
      line.receivedQuantity = received.find(
        (r) => r.productId === line.productId,
      )!.receivedQuantity;
      const offer = ctx.state.offers.find(
        (o) => o.storeId === order.storeId && o.product.id === line.productId,
      );
      if (offer) offer.stock += line.receivedQuantity;
    }
    const delivered = order.lines.reduce(
      (sum, line) => sum + line.unitPriceKobo * line.receivedQuantity!,
      0,
    );
    // The routing fee is charged on delivered goods only, never on an undelivered order.
    order.deliveredKobo = delivered;
    order.routingFeeKobo = Math.floor(
      (delivered * RESTOCK_ROUTING_FEE_BPS) / 10_000,
    );
    order.supplierNetKobo = delivered - order.routingFeeKobo;
    // Goods bought on stock credit become money owed, repaid from payouts.
    if (order.payment === 'stock_credit')
      ctx.state.credit.owedKobo += delivered;
    ctx.state.deliveredOn.set(order.id, lagosDate(ctx.now));
    order.status = order.lines.every(
      (line) => line.receivedQuantity === line.quantity,
    )
      ? 'delivered'
      : 'disputed';
    return ok(order);
  },
};
