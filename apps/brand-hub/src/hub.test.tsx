import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createApi } from '../../../packages/contracts/src/client.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { EMPTY_DRAFT, forecast, resultsCsv, stepProblem, toNewCampaign, type Campaign, type Results } from './campaigns.js';
import { Desk } from './desk.js';
import { HubProvider } from './hub.js';
import { Session } from './session.js';
import { SignIn } from './Shell.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

describe('signing in to the Brand Hub', () => {
  it('lets a brand in and keeps everyone else out', async () => {
    const holder: { session?: Session } = {};
    const api = createApi({ mode: 'mock', token: () => holder.session?.token ?? null, newKey: newId });
    holder.session = new Session(api, newId);
    expect(await holder.session.sendCode('0803 000 0002')).toBeNull();
    expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBe('not_brand');
    expect(holder.session.token).toBeNull();
    expect(await holder.session.sendCode('12')).toBe('invalid_phone');
    expect(await holder.session.sendCode('0803 000 0004')).toBeNull();
    expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
    expect(holder.session.me?.roles).toContain('brand');
  });

  it('shows the sign-in card before anyone is signed in', () => {
    const html = renderToStaticMarkup(
      <HubProvider config={{ mode: 'mock', newId }}>
        <SignIn />
      </HubProvider>,
    );
    expect(html).toContain('Brand Hub');
  });
});

describe('the campaign builder', () => {
  const draft = { ...EMPTY_DRAFT, shopperRewardNaira: '80', shopBonusNaira: '40', budgetNaira: '10,000,000' };

  it('forecasts buyer-days and fees with the rules the API applies', () => {
    expect(forecast(draft)).toMatchObject({ rewardPerBuyerDayKobo: 18_000, costPerBuyerDayKobo: 26_000, rewardsShareBps: 6_923, expectedBuyerDays: 38_461, problem: null });
    expect(forecast({ ...draft, shopperRewardNaira: '10', shopBonusNaira: '0' }).problem).toBe('rewards_too_low');
    expect(toNewCampaign(draft, 'brand-hub-1')).toMatchObject({ shopperPointsPerUnit: 80, merchantBonusPerUnitKobo: 4_000, budgetKobo: 1_000_000_000, type: 'points_on_purchase' });
  });

  it('holds each step until it is filled in', () => {
    expect(stepProblem('products', draft, '2026-12-17')).toBe('brand.new.pickProduct');
    expect(stepProblem('where', { ...draft, cities: ['abuja'], startsOn: '2026-12-01', endsOn: '2026-12-30' }, '2026-12-17')).toBe('brand.new.startLater');
    expect(stepProblem('where', { ...draft, cities: ['abuja'], startsOn: '2026-12-20', endsOn: '2026-12-20' }, '2026-12-17')).toBe('brand.new.endAfter');
    expect(stepProblem('reward', { ...draft, budgetNaira: '' }, '2026-12-17')).toBe('brand.new.budgetNeeded');
    expect(stepProblem('review', { ...draft, name: 'Malt month', certificate: 'FC' }, '2026-12-17')).toBe('brand.new.certificateNeeded');
    expect(stepProblem('review', { ...draft, name: 'Malt month', certificate: 'FCCPC/2026/1' }, '2026-12-17')).toBeNull();
  });

  it('writes results as CSV with withheld groups left blank', () => {
    const csv = resultsCsv({ name: 'Malt, Abuja' } as Campaign, {
      spentKobo: 100_000,
      shopperRewardsKobo: 60_000,
      merchantBonusesKobo: 20_000,
      buyerFeesKobo: 20_000,
      costPerBuyerDayKobo: null,
      total: { shoppers: null, suppressed: true, verifiedUnits: null, buyerDays: null },
      byDay: [],
      byArea: [{ city: 'abuja', area: 'Garki', shoppers: null, suppressed: true, verifiedUnits: null, buyerDays: null }],
    } as unknown as Results);
    expect(csv).toContain('campaign,"Malt, Abuja"');
    expect(csv).toContain('area,"Garki, abuja",,,');
  });
});

describe('the desk against the API contract', () => {
  it('reads the wallet, campaigns and claims, and sets up a campaign on a claimed product', async () => {
    const api = createApi({ mode: 'mock', token: () => 'mock-brand', newKey: newId });
    const desk = new Desk(api, newId);
    const wallet = await desk.wallet();
    expect(wallet?.accountNumber).toMatch(/^\d{10}$/);
    const claims = (await desk.claims(wallet!.brandId)) ?? [];
    const claimed = claims.find((c) => c.status === 'approved');
    expect(await desk.campaigns()).not.toBeNull();
    if (!claimed) return;
    const made = await desk.create(
      toNewCampaign(
        { ...EMPTY_DRAFT, name: 'Hub test', productIds: [claimed.productId], cities: ['abuja'], startsOn: '2027-03-01', endsOn: '2027-03-30', shopperRewardNaira: '100', shopBonusNaira: '50', budgetNaira: '1000000' },
        'brand-hub-test-1',
      ),
    );
    expect(made.ok).toBe(true);
    if (made.ok) expect((await desk.certify(made.value.id, 'FCCPC/2027/9')).ok).toBe(true);
  });
});
