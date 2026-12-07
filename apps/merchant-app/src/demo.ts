import type { ChappiApi } from '../../../packages/contracts/src/client.js';

// In mock mode the app holds the whole API, so nobody else places orders. After sign-in two
// sample orders are placed as the sample shopper, so the Orders tab shows real work to do.
export async function placeSampleOrders(
  api: ChappiApi,
  storeId: string,
  actAsShopper: (on: boolean) => void,
  newId: () => string,
): Promise<number> {
  const { data } = await api.GET('/v1/stores/{storeId}/offers', {
    params: { path: { storeId } },
  });
  const offers = (data?.items ?? []).filter((o) => o.stock >= 3);
  const baskets = [offers.slice(0, 3), offers.slice(1, 3)].filter(
    (b) => b.length > 0,
  );
  let placed = 0;
  actAsShopper(true);
  try {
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
  } finally {
    actAsShopper(false);
  }
  return placed;
}
