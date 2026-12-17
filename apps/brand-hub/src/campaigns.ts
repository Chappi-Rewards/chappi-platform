import {
  CAMPAIGN_MIN_REWARDS_SHARE_BPS,
  CAMPAIGN_SETUP_FEE_KOBO,
  CAMPAIGN_UNITS_PER_100_BUYER_DAYS,
  MIN_REWARD_PER_BUYER_DAY_KOBO,
  POINT_VALUE_KOBO,
  VERIFIED_BUYER_FEE_KOBO,
} from '../../../packages/config/params.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type Campaign = S['Campaign'];
export type Results = S['CampaignResults'];
export type Wallet = S['BrandWallet'];
export type Claim = S['BrandClaim'];
export type City = S['City'];

export interface Draft {
  name: string;
  productIds: string[];
  cities: City[];
  startsOn: string;
  endsOn: string;
  // Typed in naira; converted to kobo and points when sent.
  shopperRewardNaira: string;
  shopBonusNaira: string;
  budgetNaira: string;
  certificate: string;
}

export const EMPTY_DRAFT: Draft = {
  name: '',
  productIds: [],
  cities: [],
  startsOn: '',
  endsOn: '',
  shopperRewardNaira: '',
  shopBonusNaira: '',
  budgetNaira: '',
  certificate: '',
};

const naira = (typed: string): number | null => {
  const value = Number(typed.replace(/[,\s₦]/g, ''));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};

// What the brand sees before it sends a campaign: the same rules the API applies (revenue.md).
export function forecast(draft: Draft): {
  rewardPerBuyerDayKobo: number;
  costPerBuyerDayKobo: number;
  rewardsShareBps: number;
  expectedBuyerDays: number;
  rewardsKobo: number;
  feesKobo: number;
  setupFeeKobo: number;
  problem: 'rewards_too_low' | 'rewards_share_too_low' | null;
} {
  const points = Math.floor((naira(draft.shopperRewardNaira) ?? 0) / POINT_VALUE_KOBO);
  const bonus = naira(draft.shopBonusNaira) ?? 0;
  const budget = naira(draft.budgetNaira) ?? 0;
  const perUnit = points * POINT_VALUE_KOBO + bonus;
  const reward = Math.floor((perUnit * CAMPAIGN_UNITS_PER_100_BUYER_DAYS) / 100);
  const cost = reward + VERIFIED_BUYER_FEE_KOBO;
  const share = Math.floor((reward * 10_000) / cost);
  const days = cost ? Math.floor(budget / cost) : 0;
  return {
    rewardPerBuyerDayKobo: reward,
    costPerBuyerDayKobo: cost,
    rewardsShareBps: share,
    expectedBuyerDays: days,
    rewardsKobo: days * reward,
    feesKobo: days * VERIFIED_BUYER_FEE_KOBO,
    setupFeeKobo: CAMPAIGN_SETUP_FEE_KOBO,
    problem: reward < MIN_REWARD_PER_BUYER_DAY_KOBO ? 'rewards_too_low' : share < CAMPAIGN_MIN_REWARDS_SHARE_BPS ? 'rewards_share_too_low' : null,
  };
}

export type Step = 'products' | 'where' | 'reward' | 'review';
export const STEPS: Step[] = ['products', 'where', 'reward', 'review'];

// Which step of the builder is not ready yet, if any.
export function stepProblem(step: Step, draft: Draft, today: string): string | null {
  if (step === 'products') return draft.productIds.length ? null : 'brand.new.pickProduct';
  if (step === 'where') {
    if (!draft.cities.length) return 'brand.new.pickCity';
    if (!draft.startsOn || draft.startsOn < today) return 'brand.new.startLater';
    if (!draft.endsOn || draft.endsOn <= draft.startsOn) return 'brand.new.endAfter';
    return null;
  }
  if (step === 'reward') {
    if (!naira(draft.budgetNaira)) return 'brand.new.budgetNeeded';
    const f = forecast(draft);
    return f.problem === 'rewards_too_low' ? 'brand.new.rewardTooLow' : f.problem === 'rewards_share_too_low' ? 'brand.new.shareTooLow' : null;
  }
  if (draft.name.trim().length < 3) return 'brand.new.nameNeeded';
  if (draft.certificate.trim().length < 4) return 'brand.new.certificateNeeded';
  return null;
}

export function toNewCampaign(draft: Draft, clientCampaignId: string): S['NewCampaign'] {
  return {
    clientCampaignId,
    name: draft.name.trim(),
    type: 'points_on_purchase',
    productIds: draft.productIds,
    cities: draft.cities,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    shopperPointsPerUnit: Math.floor((naira(draft.shopperRewardNaira) ?? 0) / POINT_VALUE_KOBO),
    merchantBonusPerUnitKobo: naira(draft.shopBonusNaira) ?? 0,
    budgetKobo: naira(draft.budgetNaira) ?? 0,
  };
}

// Results as a CSV file for the brand's own analysis; withheld groups stay blank.
export function resultsCsv(campaign: Campaign, results: Results): string {
  const cell = (value: string | number | null) => {
    const text = value === null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows: (string | number | null)[][] = [
    ['campaign', campaign.name],
    ['spent_naira', results.spentKobo / 100],
    ['shopper_rewards_naira', results.shopperRewardsKobo / 100],
    ['shop_bonuses_naira', results.merchantBonusesKobo / 100],
    ['buyer_fees_naira', results.buyerFeesKobo / 100],
    ['cost_per_buyer_day_naira', results.costPerBuyerDayKobo === null ? null : results.costPerBuyerDayKobo / 100],
    [],
    ['group', 'name', 'shoppers', 'verified_units', 'buyer_days'],
    ['total', '', results.total.shoppers, results.total.verifiedUnits, results.total.buyerDays],
    ...results.byDay.map((d) => ['day', d.date, d.shoppers, d.verifiedUnits, d.buyerDays]),
    ...results.byArea.map((a) => ['area', `${a.area}, ${a.city}`, a.shoppers, a.verifiedUnits, a.buyerDays]),
  ];
  return `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
}

export function statusKey(status: Campaign['status']): string {
  return `brand.status.${status}`;
}

// The day a running campaign is on, counted from its start.
export function dayOf(campaign: Campaign, today: string): number {
  const start = Date.parse(`${campaign.startsOn}T00:00:00Z`);
  return Math.max(1, Math.floor((Date.parse(`${today}T00:00:00Z`) - start) / 86_400_000) + 1);
}

export function lagosToday(now = new Date()): string {
  return new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
}
