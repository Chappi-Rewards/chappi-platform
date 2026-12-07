import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RESTOCK_ROUTING_FEE_BPS } from '../../../packages/config/params.js';
import { createApi } from '../../../packages/contracts/src/client.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { deliveryWindows, feeOn, OrderDesk } from './orders.js';
import { PortalProvider } from './portal.js';
import { Session } from './session.js';
import { SignIn } from './Shell.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

describe('signing in to the portal', () => {
  it('lets distributor staff in with their supplier, and keeps everyone else out', async () => {
    const holder: { session?: Session } = {};
    const api = createApi({
      mode: 'mock',
      token: () => holder.session?.token ?? null,
      newKey: newId,
    });
    holder.session = new Session(api, newId);
    expect(await holder.session.sendCode('0803 000 0001')).toBeNull(); // a shop owner
    expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBe(
      'not_distributor',
    );
    expect(holder.session.token).toBeNull();
    expect(await holder.session.sendCode('0803 000 0003')).toBeNull();
    expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
    expect(holder.session.supplierId).toBe('sup-northern-star');
  });
});

describe('orders', () => {
  it('confirms an order into a delivery window and declines another with a reason', async () => {
    const holder: { token: string } = { token: 'mock-merchant' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const { data: offers } = await api.GET(
      '/v1/suppliers/{supplierId}/offers',
      { params: { path: { supplierId: 'sup-northern-star' } } },
    );
    const lines = offers!.items
      .slice(0, 2)
      .map((o) => ({ productId: o.product.id, quantity: o.minimumQuantity }));
    for (let i = 0; i < 2; i++)
      await api.POST('/v1/stores/{storeId}/restock-orders', {
        params: {
          path: { storeId: 'st-alhaji-musa' },
          header: { 'Idempotency-Key': newId() },
        },
        body: {
          clientOrderId: `r-${newId()}`,
          supplierId: 'sup-northern-star',
          payment: 'pay_on_delivery',
          lines,
        },
      });

    holder.token = 'mock-distributor';
    const desk = new OrderDesk(api, () => 'sup-northern-star', newId);
    const placed = (await desk.list('placed'))!;
    expect(placed.length).toBeGreaterThanOrEqual(2);
    const [first, second] = placed;
    const [window] = deliveryWindows(new Date(), 2);
    const accepted = (await desk.accept(first!.id, window!))!;
    expect(accepted).toMatchObject({
      status: 'accepted',
      deliveryWindow: window,
    });
    expect(await desk.decline(second!.id, 'no')).toBe('too_short');
    expect(
      await desk.decline(second!.id, 'Out of malt until Monday'),
    ).toMatchObject({
      status: 'declined',
      declineReason: 'Out of malt until Monday',
    });
    expect((await desk.list('accepted'))!.some((o) => o.id === first!.id)).toBe(
      true,
    );
  });

  it('offers two windows a day from tomorrow in Lagos, and works out the routing fee in kobo', () => {
    const windows = deliveryWindows(new Date('2026-12-07T22:30:00Z'), 2);
    expect(windows).toHaveLength(4);
    expect(windows[0]).toEqual({
      from: '2026-12-08T08:00:00.000Z',
      to: '2026-12-08T12:00:00.000Z',
    });
    const { feeKobo, netKobo } = feeOn(7_440_000);
    expect(feeKobo).toBe(
      Math.floor((7_440_000 * RESTOCK_ROUTING_FEE_BPS) / 10_000),
    );
    expect(feeKobo + netKobo).toBe(7_440_000);
  });

  it('opens on sign-in, in the language pack', () => {
    const html = renderToStaticMarkup(
      <PortalProvider config={{ newId }}>
        <SignIn />
      </PortalProvider>,
    );
    expect(html).toContain('Distributor portal');
  });
});
