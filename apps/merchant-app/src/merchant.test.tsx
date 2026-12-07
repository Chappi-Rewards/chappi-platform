import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SALE_QR_EXPIRY_MINUTES } from '../../../packages/config/params.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/mobile-core/src/index.js';
import { App, makeApi } from './App.js';
import { placeSampleOrders, placeSampleRestock } from './demo.js';
import { koboToTyped, nairaToKobo, toUnits } from './money.js';
import { Orders, timeLeft } from './orders.js';
import { Products } from './products.js';
import { allArrived, Restock } from './restock.js';
import { monthName, signed } from './screens/Wallet.js';
import { feeShareBps, Wallet } from './wallet.js';
import { toInternational, toLocal } from './phone.js';
import { greetingKey } from './screens/Home.js';
import { SaleDone } from './screens/SaleDone.js';
import { secondsLeft } from './screens/SaleQr.js';
import { Session } from './session.js';
import { Till, type Offer as TillOffer } from './till.js';
import { SalesSync } from './sync.js';
import { Bills } from './bills.js';
import { Alerts } from './alerts.js';
import { Support } from './support.js';
import { HelpAnswer } from './screens/Help.js';
import {
  MemoryStore,
  OfflineCache,
} from '../../../packages/mobile-core/src/offline.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

// A signed-in shop, with a switch to act as the shopper on the same in-app API.
async function signedIn() {
  const holder: { token: string | null } = { token: null };
  const api = makeApi({ newId }, () => holder.token);
  const session = new Session(api, newId);
  expect(await session.sendCode('0803 000 0001')).toBeNull();
  expect(await session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
  holder.token = session.token;
  const asShopper = async <T,>(act: () => Promise<T>) => {
    holder.token = 'mock-shopper';
    try {
      return await act();
    } finally {
      holder.token = session.token;
    }
  };
  const actAs = (token: string | null) => {
    holder.token = token ?? session.token;
  };
  return { api, session, asShopper, actAs };
}

describe('phone numbers', () => {
  it('turns the way shops type numbers into the international form and back', () => {
    expect(toInternational('0803 412 7781')).toBe('+2348034127781');
    expect(toInternational('2348034127781')).toBe('+2348034127781');
    expect(toInternational('+234 803-412-7781')).toBe('+2348034127781');
    expect(toInternational('803 412 7781')).toBeNull();
    expect(toLocal('+2348034127781')).toBe('0803 412 7781');
  });
});

describe('signing in', () => {
  it('sends a code only to a registered shop phone, then signs in with it', async () => {
    const api = makeApi({ newId }, () => null);
    const session = new Session(api, newId);
    expect(await session.sendCode('0803 412')).toBe('invalid_phone');
    expect(await session.sendCode('0809 999 9999')).toBe('not_registered');
    expect(await session.sendCode('0803 000 0001')).toBeNull();
    expect(await session.signIn('000000')).toBe('wrong_code');
    expect(await session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
    expect(session.storeId).toBe('st-alhaji-musa');
    session.signOut();
    expect(session.storeId).toBeNull();
  });
});

describe('the till', () => {
  it('builds a basket within the stock on the shelf', async () => {
    const { api } = await signedIn();
    const till = new Till(api, 'st-alhaji-musa', newId);
    const offers = (await till.offers())!;
    const malt = offers.find((o) => o.product.id === 'p-malt')!;
    expect((await till.offers('malt'))!.map((o) => o.product.id)).toEqual([
      'p-malt',
    ]);
    for (let i = 0; i < malt.stock + 3; i += 1) till.add(malt);
    expect(till.items).toBe(malt.stock);
    till.remove('p-malt');
    expect(till.totalKobo).toBe((malt.stock - 1) * malt.priceKobo);
    while (till.items > 0) till.remove('p-malt');
    expect(till.lines).toEqual([]);
    expect(await till.record()).toBeNull();
  });

  it('records the sale with how it was paid, and sees the shopper scan its QR', async () => {
    const { api, asShopper } = await signedIn();
    const till = new Till(api, 'st-alhaji-musa', newId);
    const offers = (await till.offers())!;
    till.add(offers.find((o) => o.product.id === 'p-malt')!);
    till.add(offers.find((o) => o.product.id === 'p-malt')!);
    till.paymentMethod = 'pos';
    await till.record();
    const sale = till.sale!;
    expect(sale).toMatchObject({ status: 'pending', paymentMethod: 'pos' });
    const left = secondsLeft(sale.qr!.expiresAt, Date.now());
    expect(left).toBeGreaterThan(SALE_QR_EXPIRY_MINUTES * 60 - 5);
    expect(left).toBeLessThanOrEqual(SALE_QR_EXPIRY_MINUTES * 60);
    expect((await till.refresh())!.status).toBe('pending');
    await asShopper(() =>
      api.POST('/v1/sale-claims', {
        params: { header: { 'Idempotency-Key': newId() } },
        body: { token: sale.qr!.token, payWithPoints: false },
      }),
    );
    expect((await till.refresh())!.status).toBe('verified');
    till.clear();
    expect(till.sale).toBeNull();
    expect(till.paymentMethod).toBe('cash');
  });

  it('verifies a customer without the app by the code sent to their phone', async () => {
    const { api } = await signedIn();
    const till = new Till(api, 'st-alhaji-musa', newId);
    till.add((await till.offers())![0]);
    await till.record();
    expect(await till.sendPhoneCode('12345')).toBe('invalid_phone');
    expect(await till.sendPhoneCode('0803 000 0002')).toBeNull();
    expect(await till.confirmPhoneCode('000000')).toBe('wrong_code');
    expect(await till.confirmPhoneCode(SAMPLE_PHONE_CODE)).toBeNull();
    expect(till.sale!.status).toBe('verified');
  });
});

describe('screens', () => {
  const render = (element: ReactElement) =>
    renderToStaticMarkup(
      <I18nProvider translator={new Translator()}>{element}</I18nProvider>,
    );

  it('opens on sign-in, in the language pack, with no text outside it', () => {
    const html = render(<App config={{ newId }} />);
    expect(html).toContain('Sell &amp; Earn &amp; Grow.');
    expect(html).toContain('Send code');
  });

  it('greets by the hour in Lagos', () => {
    expect(greetingKey(new Date('2026-12-07T07:00:00Z'))).toBe(
      'merchant.home.morning',
    );
    expect(greetingKey(new Date('2026-12-07T12:30:00Z'))).toBe(
      'merchant.home.afternoon',
    );
    expect(greetingKey(new Date('2026-12-07T18:00:00Z'))).toBe(
      'merchant.home.evening',
    );
  });

  it('shows how the sale was paid and the points earned', async () => {
    const { api, asShopper } = await signedIn();
    const till = new Till(api, 'st-alhaji-musa', newId);
    till.add((await till.offers())!.find((o) => o.product.id === 'p-malt')!);
    till.paymentMethod = 'transfer';
    await till.record();
    const sale = till.sale!;
    expect(
      render(<SaleDone sale={sale} onNewSale={() => undefined} />),
    ).toContain('Saved without customer points.');
    await asShopper(() =>
      api.POST('/v1/sale-claims', {
        params: { header: { 'Idempotency-Key': newId() } },
        body: { token: sale.qr!.token, payWithPoints: false },
      }),
    );
    const done = (await till.refresh())!;
    const html = render(<SaleDone sale={done} onNewSale={() => undefined} />);
    expect(html).toContain('by Transfer');
    expect(html).toContain(
      `The customer earned ${done.pointsEarned + done.brandPointsEarned} points.`,
    );
  });
});

describe('typed money', () => {
  it('reads naira as typed into whole kobo, without decimals', () => {
    expect(nairaToKobo('1100')).toBe(110000);
    expect(nairaToKobo('₦1,100.5')).toBe(110050);
    expect(nairaToKobo('0.07')).toBe(7);
    expect(nairaToKobo('1.234')).toBeNull();
    expect(nairaToKobo('abc')).toBeNull();
    expect(koboToTyped(110050)).toBe('1100.50');
    expect(koboToTyped(110000)).toBe('1100');
    expect(toUnits('1,200')).toBe(1200);
    expect(toUnits('2.5')).toBeNull();
  });
});

describe('products', () => {
  it('changes price and stock, adds from the catalogue and sends a new product for review', async () => {
    const { api, session } = await signedIn();
    const products = new Products(api, session.storeId!, newId);
    const mine = (await products.offers())!;
    const first = mine[0]!;
    expect(await products.save(first.product.id, 'lots', '3')).toBe(
      'invalid_price',
    );
    expect(await products.save(first.product.id, '950', '-1')).toBe(
      'invalid_stock',
    );
    const saved = await products.save(first.product.id, '950', '12');
    expect(saved).toMatchObject({ priceKobo: 95000, stock: 12 });

    const words = mine[0]!.product.brand;
    const found = (await products.catalogue(words))!;
    expect(found.every((p) => !mine.some((o) => o.product.id === p.id))).toBe(
      true,
    );

    const blank = { brand: '', name: '', size: '', category: '', barcode: '' };
    expect(await products.submit(blank, '500', '4')).toBe('missing_details');
    const sent = await products.submit(
      {
        brand: 'Gari Gold',
        name: 'Yellow Garri',
        size: '1kg',
        category: 'Grains',
        barcode: '',
      },
      '1,500',
      '6',
    );
    expect(sent).toMatchObject({
      priceKobo: 150000,
      stock: 6,
      product: { status: 'in_review' },
    });
  });
});

describe('online orders', () => {
  it('accepts, packs with an item out, declines and hands over with the pickup code', async () => {
    const { api, session, asShopper } = await signedIn();
    const storeId = session.storeId!;
    const placed = await placeSampleOrders(
      api,
      storeId,
      () => undefined,
      newId,
    ).catch(() => 0);
    expect(placed).toBe(0); // as the shop, it may not place orders
    const count = await asShopper(() =>
      placeSampleOrders(api, storeId, () => undefined, newId),
    );
    expect(count).toBe(2);

    const orders = new Orders(api, storeId, newId);
    const [a, b] = (await orders.list('placed'))!;
    expect(timeLeft(a!.acceptBy, Date.parse(a!.acceptBy) - 65000)).toBe('1:05');
    expect((await orders.decline(b!.id, 'shop_closed'))?.status).toBe(
      'cancelled',
    );

    expect((await orders.accept(a!.id))?.status).toBe('accepted');
    const out = a!.lines[0]!.productId;
    const ready = (await orders.ready(a!.id, [out]))!;
    expect(ready.status).toBe('ready');
    expect(ready.lines.some((l) => l.productId === out && l.quantity > 0)).toBe(
      false,
    );

    expect(await orders.handOver(a!.id, '000000')).toBe('wrong_code');
    const code = await asShopper(
      async () =>
        (
          await api.GET('/v1/orders/{orderId}', {
            params: { path: { orderId: a!.id } },
          })
        ).data?.handoverCode,
    );
    const done = await orders.handOver(a!.id, code ?? '');
    expect(done).toMatchObject({ status: 'handed_over' });
  });
});

describe('restock', () => {
  it('orders at least the minimum, within stock credit, and confirms a short delivery', async () => {
    const { api, session, actAs } = await signedIn();
    const restock = new Restock(api, session.storeId!, newId);
    const suppliers = (await restock.suppliers())!;
    expect(suppliers.length).toBeGreaterThan(0);
    const offers = (await restock.open(suppliers[0]!))!;
    const [first, second] = offers;
    restock.add(first!);
    expect(restock.quantity(first!.product.id)).toBe(first!.minimumQuantity);
    restock.add(first!);
    restock.remove(first!.product.id);
    restock.remove(first!.product.id);
    expect(restock.lines).toHaveLength(0); // below the minimum the line goes
    restock.add(first!);
    restock.add(second!);
    expect(restock.totalKobo).toBe(
      first!.priceKobo * first!.minimumQuantity +
        second!.priceKobo * second!.minimumQuantity,
    );

    const credit = await restock.stockCredit();
    if (credit && credit.availableKobo < restock.totalKobo) {
      restock.payment = 'stock_credit';
      expect(await restock.place()).toBe('no_credit');
    }
    restock.payment = 'pay_on_delivery';
    const placed = await restock.place();
    expect(placed).toMatchObject({
      status: 'placed',
      payment: 'pay_on_delivery',
    });
    expect(restock.lines).toHaveLength(0);

    expect(
      await placeSampleRestock(api, session.storeId!, actAs, newId),
    ).toBeGreaterThan(0);
    const accepted = (await restock.orders())!.find(
      (o) => o.status === 'accepted',
    )!;
    expect(accepted.deliveryWindow).not.toBeNull();
    const received = allArrived(accepted);
    const short = accepted.lines[0]!;
    received[short.productId] = short.quantity - 1;
    const done = (await restock.confirmDelivery(accepted.id, received))!;
    expect(done.status).toBe('disputed');
    expect(done.deliveredKobo).toBe(accepted.totalKobo - short.unitPriceKobo);
  });
});

describe('wallet', () => {
  it('shows the next payout itemised, past payouts, statements and the fee share', async () => {
    const { api, session } = await signedIn();
    const till = new Till(api, session.storeId!, newId);
    till.add((await till.offers())![0]!);
    expect(await till.record()).toMatchObject({ status: expect.any(String) });
    const wallet = new Wallet(api, session.storeId!, newId);
    const summary = (await wallet.summary())!;
    expect(summary.wallet.todayVerifiedSales).toBeGreaterThanOrEqual(0);
    expect(summary.today?.status).toBe('building');
    expect(summary.today!.netKobo).toBe(
      summary.today!.lines.reduce((sum, l) => sum + l.amountKobo, 0),
    );
    expect((await wallet.payouts())!.length).toBeGreaterThan(0);
    const statements = (await wallet.statements())!;
    for (const st of statements)
      expect(st.feesChargedKobo).toBeLessThanOrEqual(st.feeCapKobo);
    expect(feeShareBps(1_900, 100_000)).toBe(190);
    expect(feeShareBps(5, 0)).toBe(0);
    expect(signed(-92_200)).toBe('(₦922)');
    expect(monthName('2026-12', 'en')).toBe('December 2026');
  });

  it('moves payouts to an account the bank confirms', async () => {
    const { api, session } = await signedIn();
    const wallet = new Wallet(api, session.storeId!, newId);
    const banks = (await wallet.banks())!;
    expect(banks.length).toBeGreaterThan(0);
    expect(await wallet.setAccount(null, '0123457788')).toBe('choose_bank');
    expect(await wallet.setAccount(banks[0]!.code, '01234')).toBe(
      'invalid_number',
    );
    const saved = await wallet.setAccount(banks[0]!.code, '0123 457 788');
    expect(saved).toMatchObject({
      bankName: banks[0]!.name,
      accountNumberLast4: '7788',
    });
    expect((await wallet.summary())!.wallet.account).toMatchObject({
      accountNumberLast4: '7788',
    });
  });

  it('applies for stock credit only with consent, and growth credit only as a Partner Store', async () => {
    const { api, session } = await signedIn();
    const wallet = new Wallet(api, session.storeId!, newId);
    expect(await wallet.applyForStockCredit('non_interest', false)).toBe(
      'consent_required',
    );
    const stock = await wallet.applyForStockCredit('non_interest', true);
    expect(stock).toMatchObject({ type: 'stock', product: 'non_interest' });
    const credit = (await wallet.credit())!;
    expect(credit.consentGiven).toBe(true);
    expect(
      await wallet.applyForGrowthCredit('conventional', true, 'lots', 'x'),
    ).toBe('invalid_amount');
    expect(
      await wallet.applyForGrowthCredit('conventional', true, '500000', null),
    ).toBe('choose_supplier');
    const supplierId = (await new Restock(
      api,
      session.storeId!,
      newId,
    ).suppliers())![0]!.id;
    const growth = await wallet.applyForGrowthCredit(
      'conventional',
      true,
      '500000',
      supplierId,
    );
    if (credit.partnerStore.status === 'partner_store')
      expect(growth).toMatchObject({ type: 'growth' });
    else expect(growth).toBe('not_available');
  });
});

describe('offline sales', () => {
  // The same API with no connection: every call fails before reaching Chappi.
  const unplugged = (api: ChappiApi): ChappiApi => {
    const fail = () => Promise.reject(new TypeError('Network request failed'));
    return { ...api, GET: fail, POST: fail, PUT: fail } as ChappiApi;
  };

  it('keeps the till working offline, saves the sale on the phone and sends it later once', async () => {
    const { api, session } = await signedIn();
    const storeId = session.storeId!;
    const phone = new MemoryStore();
    const cache = new OfflineCache<TillOffer[]>(phone, `offers:${storeId}`);
    expect(
      (await new Till(api, storeId, newId, cache).offers())!.length,
    ).toBeGreaterThan(0);

    const offline = new Till(unplugged(api), storeId, newId, cache);
    const offers = (await offline.offers())!;
    expect(offers.length).toBeGreaterThan(0); // from the copy on the phone
    expect(
      (await offline.offers(offers[0]!.product.name))!.length,
    ).toBeGreaterThan(0);
    offline.add(offers[0]!);
    offline.paymentMethod = 'pos';
    expect(await offline.record()).toBe('offline');
    expect(offline.items).toBe(1); // the basket waits to be saved

    const sync = new SalesSync(unplugged(api), storeId, phone, newId);
    expect(await offline.saveOffline(sync, '0803 412')).toBe('invalid_phone');
    expect(await offline.saveOffline(sync, '0803 000 0002')).toBeNull();
    expect(offline.items).toBe(0);
    expect(sync.state).toMatchObject({ pending: 1, online: false });
    expect(await sync.sync()).toEqual({ sent: 0, remaining: 1 });
    expect(await sync.overLimit()).toBe(false);

    const back = new SalesSync(api, storeId, phone, newId);
    expect(await back.sync()).toEqual({ sent: 1, remaining: 0 });
    expect(back.state).toMatchObject({ pending: 0, online: true });
    const [sent] = back.lastSent;
    expect(sent).toMatchObject({ paymentMethod: 'pos' });
    expect(back.awaitingCode).toHaveLength(1);

    const till = new Till(api, storeId, newId);
    till.sale = back.awaitingCode[0]!.sale;
    expect(await till.confirmPhoneCode(SAMPLE_PHONE_CODE)).toBeNull();
    expect(till.sale!.status).toBe('verified');
    back.codeConfirmed(sent!.id);
    expect(back.awaitingCode).toHaveLength(0);
    expect(await back.sync()).toEqual({ sent: 0, remaining: 0 });
  });

  it('moves a sale Chappi refuses to its own list instead of deleting it', async () => {
    const { api, session } = await signedIn();
    const phone = new MemoryStore();
    const sync = new SalesSync(api, session.storeId!, phone, newId);
    await sync.save({
      clientSaleId: 'till-unknown-product',
      recordedAt: new Date().toISOString(),
      paymentMethod: 'cash',
      lines: [
        {
          productId: 'p-not-sold-here',
          name: 'Nothing',
          quantity: 1,
          priceKobo: 100,
        },
      ],
      totalKobo: 100,
      customerPhone: null,
    });
    expect(await sync.sync()).toEqual({ sent: 1, remaining: 0 });
    expect((await sync.refused()).map((s) => s.clientSaleId)).toEqual([
      'till-unknown-product',
    ]);
  });
});

describe('bills and help', () => {
  it('pays airtime and electricity from the payout, within the biller limits', async () => {
    const { api, session } = await signedIn();
    const bills = new Bills(api, session.storeId!, newId);
    const airtime = (await bills.billers('airtime'))!;
    expect(airtime.every((b) => b.kind === 'airtime')).toBe(true);
    const mtn = airtime[0]!;
    expect(await bills.buy(null, '0803 412 7781', '2000')).toBe(
      'choose_biller',
    );
    expect(await bills.buy(mtn, '0803 412', '2000')).toBe('invalid_customer');
    expect(await bills.buy(mtn, '0803 412 7781', '2000.50')).toBe(
      'invalid_amount',
    );
    expect(
      await bills.buy(mtn, '0803 412 7781', String(mtn.maxKobo / 100 + 1)),
    ).toBe('invalid_amount');
    expect(await bills.buy(mtn, '0803 412 7781', '2,000')).toMatchObject({
      payWith: 'store_payout',
      amountKobo: 200000,
      customerId: '+2348034127781',
    });
    const power = (await bills.billers('electricity'))![0]!;
    expect(await bills.buy(power, '1234', '5000')).toBe('invalid_customer');
    const paid = await bills.buy(power, '4512 3456 789', '5000');
    expect(paid).toMatchObject({ kind: 'electricity' });
    expect(typeof (await bills.dueKobo())).toBe('number');
  });

  it('opens a support conversation and adds to it', async () => {
    const { api, session } = await signedIn();
    const support = new Support(api, session.storeId!, newId);
    expect(await support.ask('hi')).toBe('too_short');
    const ticket = await support.ask(
      'A sale this morning did not give my customer points.',
    );
    expect(ticket).toMatchObject({ status: 'open', storeId: session.storeId });
    const replied = await support.reply(
      (ticket as { id: string }).id,
      'It was the Malt sale.',
    );
    expect((replied as { messages: unknown[] }).messages).toHaveLength(2);
    expect(
      (await support.tickets())!.some(
        (x) => x.id === (ticket as { id: string }).id,
      ),
    ).toBe(true);
  });

  it('answers the fees question from the launch parameters', () => {
    const html = renderToStaticMarkup(
      <I18nProvider translator={new Translator()}>
        <HelpAnswer question="fees" onChat={() => undefined} />
      </I18nProvider>,
    );
    expect(html).toContain('0.5%');
    expect(html).toContain('4%');
    expect(html).toContain('2.5%');
  });
});

describe('alerts', () => {
  it('gathers new orders, deliveries and waiting sales, and refuses an unknown campaign', async () => {
    const { api, session, actAs } = await signedIn();
    const storeId = session.storeId!;
    await placeSampleOrders(api, storeId, actAs, newId);
    await placeSampleRestock(api, storeId, actAs, newId);
    const phone = new MemoryStore();
    const sync = new SalesSync(api, storeId, phone, newId);
    await sync.save({
      clientSaleId: 'till-waiting-sale',
      recordedAt: new Date().toISOString(),
      paymentMethod: 'cash',
      lines: [],
      totalKobo: 0,
      customerPhone: null,
    });
    const alerts = new Alerts(api, storeId, sync, newId);
    const list = (await alerts.list())!;
    const kinds = list.map((a) => a.kind);
    expect(kinds.filter((k) => k === 'order')).toHaveLength(2);
    expect(kinds).toContain('delivery');
    expect(list.find((a) => a.kind === 'offline')).toMatchObject({
      pending: 1,
    });
    expect(await alerts.join('campaign-unknown')).toBeNull();
  });
});
