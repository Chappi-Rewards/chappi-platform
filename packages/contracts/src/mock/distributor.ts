import { SHOP_ACTIVATION_BONUS_KOBO } from '../../../config/params.js';
import { settleCampaign } from './campaigns.js';
import { nextDay } from './fixtures.js';
import {
  error,
  ok,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

// Shops each distributor rep brought onto Chappi; activated means the shop made its first
// verified sale. Sample data for Northern Star.
export interface RepState {
  id: string;
  supplierId: string;
  name: string;
  shops: { name: string; activated: boolean }[];
}

export const SAMPLE_REPS: RepState[] = [
  {
    id: 'rep-sani',
    supplierId: 'sup-northern-star',
    name: 'Sani Musa',
    shops: [
      { name: 'Alhaji Musa Stores', activated: true },
      { name: 'Mai Shayi Provisions', activated: true },
      { name: 'Karu Corner Shop', activated: false },
    ],
  },
  {
    id: 'rep-hauwa',
    supplierId: 'sup-northern-star',
    name: 'Hauwa Bello',
    shops: [{ name: 'Mararaba Mini Mart', activated: false }],
  },
];

// A distributor sees only its own figures, never another distributor's.
function own(ctx: Context): Reply | null {
  if (!ctx.state.suppliers.some((s) => s.id === ctx.params.supplierId))
    return error(404, 'not_found', 'No such distributor');
  if (
    ctx.user !== 'distributor' ||
    ctx.state.distributor.supplierId !== ctx.params.supplierId
  ) {
    return error(403, 'forbidden', 'Only this distributor can see its figures');
  }
  return null;
}

const delivered = (ctx: Context) =>
  ctx.state.restockOrders.filter(
    (o) =>
      o.supplierId === ctx.params.supplierId &&
      (o.status === 'delivered' || o.status === 'disputed'),
  );

function guarded(handler: Handler): Handler {
  return (ctx) => own(ctx) ?? handler(ctx);
}

export const distributorHandlers: Record<string, Handler> = {
  getSupplierProfile: guarded((ctx) => {
    const supplier = ctx.state.suppliers.find(
      (s) => s.id === ctx.params.supplierId,
    )!;
    const done = delivered(ctx);
    const ordered = done
      .flatMap((o) => o.lines)
      .reduce((sum, l) => sum + l.quantity, 0);
    const received = done
      .flatMap((o) => o.lines)
      .reduce((sum, l) => sum + (l.receivedQuantity ?? 0), 0);
    return ok({
      supplierId: supplier.id,
      name: supplier.name,
      categories: supplier.categories,
      areas: supplier.areas,
      storesServed: supplier.storeIds.length,
      ordersDelivered: done.length,
      deliveredKobo: done.reduce((sum, o) => sum + (o.deliveredKobo ?? 0), 0),
      fillRateBps: ordered ? Math.floor((received * 10_000) / ordered) : null,
      disputedOrders: done.filter((o) => o.status === 'disputed').length,
      routingFeesKobo: done.reduce(
        (sum, o) => sum + (o.routingFeeKobo ?? 0),
        0,
      ),
    });
  }),

  listSupplierStores: guarded((ctx) => {
    const supplier = ctx.state.suppliers.find(
      (s) => s.id === ctx.params.supplierId,
    )!;
    const items = supplier.storeIds.map((storeId) => {
      const store = ctx.state.stores.find((s) => s.id === storeId)!;
      const orders = ctx.state.restockOrders.filter(
        (o) => o.supplierId === supplier.id && o.storeId === storeId,
      );
      const done = orders.filter(
        (o) => o.status === 'delivered' || o.status === 'disputed',
      );
      const dates = done.map((o) => ctx.state.deliveredOn.get(o.id)!).sort();
      const products = new Map<string, S['SupplierStoreProduct']>();
      for (const line of done.flatMap((o) => o.lines)) {
        const p = products.get(line.productId) ?? {
          productId: line.productId,
          name: line.name,
          unitsDelivered: 0,
          unitsSold: 0,
        };
        p.unitsDelivered += line.receivedQuantity ?? 0;
        products.set(line.productId, p);
      }
      for (const p of products.values()) {
        p.unitsSold = ctx.state.sales
          .filter(
            (s) =>
              s.storeId === storeId &&
              s.status === 'verified' &&
              s.recordedAt.slice(0, 10) >= dates[0],
          )
          .flatMap((s) => s.lines)
          .filter((l) => l.productId === p.productId)
          .reduce((sum, l) => sum + l.quantity, 0);
      }
      return {
        storeId,
        name: store.name,
        city: store.city,
        area: store.area,
        landmark: store.landmark,
        orders: orders.length,
        deliveredKobo: done.reduce((sum, o) => sum + (o.deliveredKobo ?? 0), 0),
        lastDeliveredOn: dates.at(-1) ?? null,
        products: [...products.values()],
      };
    });
    return ok({ items });
  }),

  listSupplierSettlements: guarded((ctx) => {
    const items: S['Settlement'][] = delivered(ctx).map((o) => ({
      restockOrderId: o.id,
      storeName: o.storeName,
      deliveredKobo: o.deliveredKobo ?? 0,
      routingFeeKobo: o.routingFeeKobo ?? 0,
      netKobo: o.supplierNetKobo ?? 0,
      paidBy: o.payment === 'stock_credit' ? 'bank_stock_credit' : 'store',
      paidOn: nextDay(ctx.state.deliveredOn.get(o.id)!),
    }));
    const sum = (pick: (s: S['Settlement']) => number) =>
      items.reduce((acc, s) => acc + pick(s), 0);
    return ok({
      items: items.reverse(),
      deliveredKobo: sum((s) => s.deliveredKobo),
      routingFeesKobo: sum((s) => s.routingFeeKobo),
      netKobo: sum((s) => s.netKobo),
    });
  }),

  setSupplierOffer: guarded((ctx) => {
    const product = ctx.state.products.find(
      (p) => p.id === ctx.params.productId && p.status === 'live',
    );
    if (!product)
      return error(
        404,
        'not_found',
        'Map the product to a live catalogue product first',
      );
    const input = ctx.body as S['SupplierOfferInput'] | null;
    if (
      !input ||
      !Number.isInteger(input.priceKobo) ||
      input.priceKobo < 1 ||
      !Number.isInteger(input.minimumQuantity) ||
      input.minimumQuantity < 1
    ) {
      return error(
        400,
        'invalid_offer',
        'Price and minimum order must be whole numbers above zero',
      );
    }
    const existing = ctx.state.supplierOffers.find(
      (o) =>
        o.supplierId === ctx.params.supplierId && o.product.id === product.id,
    );
    const offer = existing ?? {
      supplierId: ctx.params.supplierId,
      product,
      priceKobo: 0,
      minimumQuantity: 1,
    };
    offer.priceKobo = input.priceKobo;
    offer.minimumQuantity = input.minimumQuantity;
    if (!existing) ctx.state.supplierOffers.push(offer);
    return ok(offer);
  }),

  listSupplierCampaigns: guarded((ctx) => {
    const supplier = ctx.state.suppliers.find(
      (s) => s.id === ctx.params.supplierId,
    )!;
    const carried = ctx.state.supplierOffers
      .filter((o) => o.supplierId === supplier.id)
      .map((o) => o.product.id);
    const cities = ctx.state.stores
      .filter((s) => supplier.storeIds.includes(s.id))
      .map((s) => s.city);
    const items = ctx.state.campaigns
      .map((c) => settleCampaign(ctx, c))
      .filter(
        (c) =>
          c.status === 'scheduled' ||
          c.status === 'live' ||
          c.status === 'paused',
      )
      .filter(
        (c) =>
          c.productIds.some((id) => carried.includes(id)) &&
          c.cities.some((city) => cities.includes(city)),
      )
      .map((c) => ({
        campaignId: c.id,
        brandName: c.brandName,
        name: c.name,
        productIds: c.productIds,
        startsOn: c.startsOn,
        endsOn: c.endsOn,
        status: c.status as S['SupplierCampaign']['status'],
        storesJoined: supplier.storeIds.filter((id) =>
          ctx.state.campaignJoins.includes(`${c.id}:${id}`),
        ).length,
      }));
    return ok({ items });
  }),

  listSupplierReps: guarded((ctx) => {
    const items = ctx.state.reps
      .filter((r) => r.supplierId === ctx.params.supplierId)
      .map((r) => {
        const activated = r.shops.filter((s) => s.activated).length;
        return {
          id: r.id,
          name: r.name,
          shopsBrought: r.shops.length,
          shopsActivated: activated,
          bonusEarnedKobo: activated * SHOP_ACTIVATION_BONUS_KOBO,
        };
      });
    return ok({ items });
  }),
};
