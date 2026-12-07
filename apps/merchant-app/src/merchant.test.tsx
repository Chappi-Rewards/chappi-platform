import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SALE_QR_EXPIRY_MINUTES } from '../../../packages/config/params.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/mobile-core/src/index.js';
import { App, makeApi } from './App.js';
import { toInternational, toLocal } from './phone.js';
import { greetingKey } from './screens/Home.js';
import { SaleDone } from './screens/SaleDone.js';
import { secondsLeft } from './screens/SaleQr.js';
import { Session } from './session.js';
import { Till } from './till.js';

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
  return { api, session, asShopper };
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
    expect((await till.offers('malt'))!.map((o) => o.product.id)).toEqual(['p-malt']);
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
    const sale = (await till.record())!;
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

  it("verifies a customer without the app by the code sent to their phone", async () => {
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
    renderToStaticMarkup(<I18nProvider translator={new Translator()}>{element}</I18nProvider>);

  it('opens on sign-in, in the language pack, with no text outside it', () => {
    const html = render(<App config={{ newId }} />);
    expect(html).toContain('Sell &amp; Earn &amp; Grow.');
    expect(html).toContain('Send code');
  });

  it('greets by the hour in Lagos', () => {
    expect(greetingKey(new Date('2026-12-07T07:00:00Z'))).toBe('merchant.home.morning');
    expect(greetingKey(new Date('2026-12-07T12:30:00Z'))).toBe('merchant.home.afternoon');
    expect(greetingKey(new Date('2026-12-07T18:00:00Z'))).toBe('merchant.home.evening');
  });

  it('shows how the sale was paid and the points earned', async () => {
    const { api, asShopper } = await signedIn();
    const till = new Till(api, 'st-alhaji-musa', newId);
    till.add((await till.offers())!.find((o) => o.product.id === 'p-malt')!);
    till.paymentMethod = 'transfer';
    const sale = (await till.record())!;
    expect(render(<SaleDone sale={sale} onNewSale={() => undefined} />)).toContain('Saved without customer points.');
    await asShopper(() =>
      api.POST('/v1/sale-claims', {
        params: { header: { 'Idempotency-Key': newId() } },
        body: { token: sale.qr!.token, payWithPoints: false },
      }),
    );
    const done = (await till.refresh())!;
    const html = render(<SaleDone sale={done} onNewSale={() => undefined} />);
    expect(html).toContain('by Transfer');
    expect(html).toContain(`The customer earned ${done.pointsEarned + done.brandPointsEarned} points.`);
  });
});
