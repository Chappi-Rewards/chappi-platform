import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RESTOCK_ROUTING_FEE_BPS } from '../../../packages/config/params.js';
import { createApi } from '../../../packages/contracts/src/client.js';
import { DistributorDesk, nairaToKobo, type Settlement } from './desk.js';
import {
  demandByProductAndArea,
  monthTotals,
  months,
  payDays,
  storeSellThrough,
  totals,
} from './figures.js';
import { MoreMenu } from './More.js';
import { deliveryWindows, OrderDesk } from './orders.js';
import { PortalProvider } from './portal.js';
import { TABS } from './Shell.js';

// The menu's sign-out moves to the first tab; Next's router is not mounted in a unit test.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined }),
}));

let ids = 0;
const newId = () => `desk-key-${++ids}`;
const SUPPLIER = 'sup-northern-star';

const settlement = (
  paidOn: string,
  deliveredKobo: number,
  paidBy: Settlement['paidBy'],
): Settlement => {
  const routingFeeKobo = Math.floor(
    (deliveredKobo * RESTOCK_ROUTING_FEE_BPS) / 10_000,
  );
  return {
    restockOrderId: `r-${paidOn}-${deliveredKobo}`,
    storeName: 'Alhaji Musa Stores',
    deliveredKobo,
    routingFeeKobo,
    netKobo: deliveredKobo - routingFeeKobo,
    paidBy,
    paidOn,
  };
};

describe('prices typed in naira', () => {
  it('become whole kobo, and anything else is refused', () => {
    expect(nairaToKobo('12,000')).toBe(1_200_000);
    expect(nairaToKobo('₦ 19200.5')).toBe(1_920_050);
    expect(nairaToKobo('0.01')).toBe(1);
    for (const bad of ['', '0', 'abc', '12.345', '-5', '1e3'])
      expect(nairaToKobo(bad)).toBeNull();
  });
});

describe('the distributor figures', () => {
  const stores = [
    {
      storeId: 's1',
      name: 'Alhaji Musa Stores',
      city: 'abuja' as const,
      area: 'Nyanya',
      landmark: 'Market road',
      orders: 3,
      deliveredKobo: 100,
      lastDeliveredOn: '2026-12-10',
      products: [
        { productId: 'malt', name: 'Malt', unitsDelivered: 48, unitsSold: 36 },
        { productId: 'milk', name: 'Milk', unitsDelivered: 10, unitsSold: 2 },
      ],
    },
    {
      storeId: 's2',
      name: 'Halima Stores',
      city: 'abuja' as const,
      area: 'Nyanya',
      landmark: '',
      orders: 1,
      deliveredKobo: 50,
      lastDeliveredOn: null,
      products: [
        { productId: 'malt', name: 'Malt', unitsDelivered: 24, unitsSold: 12 },
      ],
    },
    {
      storeId: 's3',
      name: 'Garki Fresh Mart',
      city: 'abuja' as const,
      area: 'Garki',
      landmark: '',
      orders: 0,
      deliveredKobo: 0,
      lastDeliveredOn: null,
      products: [],
    },
  ];

  it('adds up demand by product and area, busiest first', () => {
    expect(demandByProductAndArea(stores)).toEqual([
      {
        productId: 'malt',
        name: 'Malt',
        area: 'Nyanya',
        shops: 2,
        unitsDelivered: 72,
        unitsSold: 48,
        sellThroughBps: 6666,
      },
      {
        productId: 'milk',
        name: 'Milk',
        area: 'Nyanya',
        shops: 1,
        unitsDelivered: 10,
        unitsSold: 2,
        sellThroughBps: 2000,
      },
    ]);
    expect(storeSellThrough(stores[0]!)).toBe(Math.floor((38 * 10_000) / 58));
    expect(storeSellThrough(stores[2]!)).toBeNull();
  });

  it('groups payments by day and month, to the kobo', () => {
    const items = [
      settlement('2026-12-17', 4_911_100, 'store'),
      settlement('2026-12-17', 1_636_000, 'bank_stock_credit'),
      settlement('2026-12-16', 812_400, 'store'),
      settlement('2026-11-30', 100_000, 'store'),
    ];
    const days = payDays(items);
    expect(days.map((d) => d.paidOn)).toEqual([
      '2026-12-17',
      '2026-12-16',
      '2026-11-30',
    ]);
    expect(days[0]).toMatchObject({
      deliveries: 2,
      deliveredKobo: 6_547_100,
      routingFeeKobo: 49_111 + 16_360,
      paidByStoresKobo: 4_911_100,
      paidByCreditKobo: 1_636_000,
    });
    expect(days[0]!.netKobo + days[0]!.routingFeeKobo).toBe(6_547_100);
    expect(months(items)).toEqual(['2026-12', '2026-11']);
    expect(monthTotals(items, '2026-11').deliveredKobo).toBe(100_000);
    expect(totals([]).netKobo).toBe(0);
  });
});

describe('a distributor on the mock API', () => {
  it('sends a confirmed order out, sees it paid after delivery, and keeps its price list', async () => {
    const holder = { token: 'mock-merchant' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const desk = new DistributorDesk(api, () => SUPPLIER, newId);
    const orders = new OrderDesk(api, () => SUPPLIER, newId);

    const { data: offers } = await api.GET(
      '/v1/suppliers/{supplierId}/offers',
      { params: { path: { supplierId: SUPPLIER } } },
    );
    const line = offers!.items[0]!;
    const { data: placed } = await api.POST(
      '/v1/stores/{storeId}/restock-orders',
      {
        params: {
          path: { storeId: 'st-alhaji-musa' },
          header: { 'Idempotency-Key': newId() },
        },
        body: {
          clientOrderId: `r-${newId()}`,
          supplierId: SUPPLIER,
          payment: 'pay_on_delivery',
          lines: [
            { productId: line.product.id, quantity: line.minimumQuantity },
          ],
        },
      },
    );

    holder.token = 'mock-distributor';
    expect(await orders.dispatch(placed!.id)).toBeNull(); // not yet accepted
    await orders.accept(placed!.id, deliveryWindows(new Date(), 1)[0]!);
    expect(await orders.dispatch(placed!.id)).toMatchObject({
      status: 'dispatched',
    });
    expect(
      (await orders.list('dispatched'))!.some((o) => o.id === placed!.id),
    ).toBe(true);

    holder.token = 'mock-merchant';
    const { data: delivered } = await api.POST(
      '/v1/restock-orders/{restockOrderId}/confirm-delivery',
      {
        params: {
          path: { restockOrderId: placed!.id },
          header: { 'Idempotency-Key': newId() },
        },
        body: {
          lines: [
            {
              productId: line.product.id,
              receivedQuantity: line.minimumQuantity,
            },
          ],
        },
      },
    );
    expect(delivered).toMatchObject({ status: 'delivered' });

    holder.token = 'mock-distributor';
    const money = (await desk.settlements())!;
    const paid = money.items.find((s) => s.restockOrderId === placed!.id)!;
    expect(paid.deliveredKobo).toBe(line.priceKobo * line.minimumQuantity);
    expect(paid.netKobo + paid.routingFeeKobo).toBe(paid.deliveredKobo);
    expect(totals(money.items).netKobo).toBe(money.netKobo);

    expect(await desk.setOffer(line.product.id, 'lots', '1')).toBe(
      'invalid_price',
    );
    expect(await desk.setOffer(line.product.id, '500', '0')).toBe(
      'invalid_minimum',
    );
    expect(await desk.setOffer(line.product.id, '12,500', '6')).toMatchObject({
      priceKobo: 1_250_000,
      minimumQuantity: 6,
    });
    expect(
      (await desk.offers())!.find((o) => o.product.id === line.product.id),
    ).toMatchObject({ priceKobo: 1_250_000 });

    expect((await desk.stores())!.length).toBeGreaterThan(0);
    expect(await desk.profile()).toMatchObject({ supplierId: SUPPLIER });
    expect(await desk.reps()).not.toBeNull();
    expect(await desk.campaigns()).not.toBeNull();
    expect(await desk.findProducts('m')).toEqual([]);
  });

  it('has the design tabs, and the More menu in the language pack', () => {
    expect(TABS.map((t) => t.href)).toEqual([
      '/orders',
      '/deliveries',
      '/money',
      '/shops',
      '/more',
    ]);
    const html = renderToStaticMarkup(
      <PortalProvider config={{ newId }}>
        <MoreMenu />
      </PortalProvider>,
    );
    for (const text of ['Price list', 'Reps', 'What brands see about you'])
      expect(html).toContain(text);
  });
});
