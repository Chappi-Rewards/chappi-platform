import type { ChappiApi } from '../../../packages/contracts/src/client.js';

// Acts as another sample user on the in-app API for a moment; null goes back to the shop.
export type ActAs = (token: string | null) => void;

async function as<T>(
  actAs: ActAs,
  token: string,
  work: () => Promise<T>,
): Promise<T> {
  actAs(token);
  try {
    return await work();
  } finally {
    actAs(null);
  }
}

// In mock mode the app holds the whole API, so nobody else places orders. After sign-in two
// sample orders are placed as the sample shopper, so the Orders tab shows real work to do.
export async function placeSampleOrders(
  api: ChappiApi,
  storeId: string,
  actAs: ActAs,
  newId: () => string,
): Promise<number> {
  const { data } = await api.GET('/v1/stores/{storeId}/offers', {
    params: { path: { storeId } },
  });
  const offers = (data?.items ?? []).filter((o) => o.stock >= 3);
  const baskets = [offers.slice(0, 3), offers.slice(1, 3)].filter(
    (b) => b.length > 0,
  );
  return as(actAs, 'mock-shopper', async () => {
    let placed = 0;
    for (const basket of baskets) {
      const id = newId();
      const { data: order } = await api.POST('/v1/orders', {
        params: { header: { 'Idempotency-Key': id } },
        body: {
          clientOrderId: `sample-${id}`,
          storeId,
          fulfilment: 'pickup',
          lines: basket.map((o, i) => ({
            productId: o.product.id,
            quantity: i + 1,
          })),
        },
      });
      if (order) placed += 1;
    }
    return placed;
  });
}

const HOUR_MS = 3_600_000;

// One restock order to each distributor, and the sample distributor confirms its own with a
// delivery window tomorrow morning, so My orders has a delivery to confirm.
export async function placeSampleRestock(
  api: ChappiApi,
  storeId: string,
  actAs: ActAs,
  newId: () => string,
): Promise<number> {
  const { data: suppliers } = await api.GET('/v1/stores/{storeId}/suppliers', {
    params: { path: { storeId } },
  });
  const serving = suppliers?.items ?? [];
  for (const supplier of serving) {
    const { data: offers } = await api.GET(
      '/v1/suppliers/{supplierId}/offers',
      { params: { path: { supplierId: supplier.id } } },
    );
    const lines = (offers?.items ?? [])
      .slice(0, 2)
      .map((o) => ({ productId: o.product.id, quantity: o.minimumQuantity }));
    if (lines.length === 0) continue;
    const id = newId();
    await api.POST('/v1/stores/{storeId}/restock-orders', {
      params: { path: { storeId }, header: { 'Idempotency-Key': id } },
      body: {
        clientOrderId: `sample-${id}`,
        supplierId: supplier.id,
        payment: 'pay_on_delivery',
        lines,
      },
    });
  }
  return as(actAs, 'mock-distributor', async () => {
    // The sample distributor sees only its own inbox; the others refuse.
    const inboxes = await Promise.all(
      serving.map((s) =>
        api.GET('/v1/suppliers/{supplierId}/restock-orders', {
          params: { path: { supplierId: s.id } },
        }),
      ),
    );
    const placed = inboxes
      .flatMap((r) => r.data?.items ?? [])
      .filter((o) => o.status === 'placed' && o.storeId === storeId);
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS);
    let accepted = 0;
    for (const order of placed) {
      const { data } = await api.POST(
        '/v1/restock-orders/{restockOrderId}/accept',
        {
          params: {
            path: { restockOrderId: order.id },
            header: { 'Idempotency-Key': newId() },
          },
          body: {
            from: tomorrow.toISOString(),
            to: new Date(tomorrow.getTime() + 4 * HOUR_MS).toISOString(),
          },
        },
      );
      if (data) accepted += 1;
    }
    return accepted;
  });
}
