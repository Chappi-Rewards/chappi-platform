import {
  CAMPAIGN_MIN_REWARDS_SHARE_BPS,
  CAMPAIGN_SETUP_FEE_KOBO,
  MIN_REWARD_PER_BUYER_DAY_KOBO,
  POINT_VALUE_KOBO,
  VERIFIED_BUYER_FEE_KOBO,
} from '../../../config/params.js';
import { lagosDate } from './fixtures.js';
import {
  error,
  ok,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';

type Campaign = S['Campaign'];

// Forecast assumption from the revenue model's sample campaign (docs/spec/model.md): 75,000
// verified units over 50,000 buyer-days, so a buyer-day averages 1.5 units.
const UNITS_PER_BUYER_DAY = { units: 3, buyerDays: 2 };

export interface BrandState {
  id: string;
  name: string;
  productIds: string[];
  lastHoldout: string[];
  wallet: {
    bankName: string;
    accountNumber: string;
    accountName: string;
    balanceKobo: number;
  };
}

export function sampleBrand(): BrandState {
  return {
    id: 'br-sunrise',
    name: 'Sunrise Beverages',
    productIds: ['p-malt'],
    lastHoldout: [],
    wallet: {
      bankName: 'Sterling Bank',
      accountNumber: '0581234567',
      accountName: 'SUNRISE BEVERAGES CAMPAIGN WALLET',
      balanceKobo: 637_040_000,
    },
  };
}

export function forecast(
  ctx: Context,
  input: Pick<
    Campaign,
    | 'productIds'
    | 'cities'
    | 'shopperPointsPerUnit'
    | 'merchantBonusPerUnitKobo'
    | 'budgetKobo'
  >,
): S['CampaignForecast'] {
  const matchedStores = ctx.state.stores.filter(
    (store) =>
      input.cities.includes(store.city) &&
      ctx.state.offers.some(
        (o) =>
          o.storeId === store.id &&
          input.productIds.includes(o.product.id) &&
          o.stock > 0,
      ),
  ).length;
  const rewardPerUnit =
    input.shopperPointsPerUnit * POINT_VALUE_KOBO +
    input.merchantBonusPerUnitKobo;
  const rewardPerBuyerDayKobo = Math.floor(
    (rewardPerUnit * UNITS_PER_BUYER_DAY.units) / UNITS_PER_BUYER_DAY.buyerDays,
  );
  const costPerBuyerDay = rewardPerBuyerDayKobo + VERIFIED_BUYER_FEE_KOBO;
  return {
    matchedStores,
    expectedBuyerDays: Math.floor(input.budgetKobo / costPerBuyerDay),
    rewardPerBuyerDayKobo,
    rewardsShareBps: Math.floor(
      (rewardPerBuyerDayKobo * 10_000) / costPerBuyerDay,
    ),
  };
}

const unspent = (c: Campaign) => c.budgetKobo - c.spentKobo;

// Dates decide whether a scheduled campaign is live, or a running one has ended.
export function settleCampaign(ctx: Context, c: Campaign): Campaign {
  const today = lagosDate(ctx.now);
  if (c.status === 'scheduled' && c.startsOn <= today) c.status = 'live';
  if (
    (c.status === 'live' ||
      c.status === 'paused' ||
      c.status === 'scheduled') &&
    c.endsOn < today
  )
    finish(ctx, c, 'ended');
  return c;
}

export function finish(
  ctx: Context,
  c: Campaign,
  status: 'ended' | 'exhausted',
): void {
  c.refundedKobo = unspent(c);
  ctx.state.brand.wallet.balanceKobo += c.refundedKobo;
  c.status = status;
}

function brandOnly(ctx: Context): Reply | null {
  return ctx.user === 'brand'
    ? null
    : error(403, 'forbidden', 'Only the brand can do this');
}

function brandAction(
  ctx: Context,
  allowed: Campaign['status'][],
  act: (c: Campaign) => Reply | null,
): Reply {
  const refused = brandOnly(ctx);
  if (refused) return refused;
  const c = ctx.state.campaigns.find((x) => x.id === ctx.params.campaignId);
  if (!c) return error(404, 'not_found', 'No such campaign');
  settleCampaign(ctx, c);
  if (!allowed.includes(c.status))
    return error(409, `campaign_${c.status}`, `The campaign is ${c.status}`);
  return act(c) ?? ok(c);
}

function validate(ctx: Context, input: S['NewCampaign'] | null): Reply | null {
  if (
    !input ||
    typeof input.clientCampaignId !== 'string' ||
    typeof input.name !== 'string' ||
    input.name.trim().length < 3
  ) {
    return error(
      400,
      'invalid_campaign',
      'A campaign needs a clientCampaignId and a name',
    );
  }
  if (input.type !== 'points_on_purchase') {
    return error(
      400,
      'type_not_available',
      'The mock runs points on purchase campaigns; other types follow',
    );
  }
  const brand = ctx.state.brand;
  if (
    !Array.isArray(input.productIds) ||
    !input.productIds.length ||
    input.productIds.some((id) => !brand.productIds.includes(id))
  ) {
    return error(
      400,
      'unclaimed_product',
      'A campaign runs only on products the brand has claimed',
    );
  }
  const cities: S['City'][] = ['abuja', 'kaduna', 'kano'];
  if (
    !Array.isArray(input.cities) ||
    !input.cities.length ||
    input.cities.some((c) => !cities.includes(c))
  ) {
    return error(400, 'invalid_cities', 'Choose Abuja, Kaduna or Kano');
  }
  const today = lagosDate(ctx.now);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.startsOn ?? '') ||
    input.startsOn < today ||
    !(input.endsOn > input.startsOn)
  ) {
    return error(
      400,
      'invalid_dates',
      'Start today or later and end after the start',
    );
  }
  const amounts = [
    input.shopperPointsPerUnit,
    input.merchantBonusPerUnitKobo,
    input.budgetKobo,
  ];
  if (
    amounts.some((n) => !Number.isInteger(n) || n < 0) ||
    input.budgetKobo < 1
  ) {
    return error(
      400,
      'invalid_amounts',
      'Rewards and budget must be whole numbers',
    );
  }
  return null;
}

export const campaignHandlers: Record<string, Handler> = {
  createCampaign: (ctx) => {
    const refused = brandOnly(ctx);
    if (refused) return refused;
    const input = ctx.body as S['NewCampaign'] | null;
    const existing = ctx.state.campaigns.find(
      (c) => c.clientCampaignId === input?.clientCampaignId,
    );
    if (existing) return ok(settleCampaign(ctx, existing));
    const invalid = validate(ctx, input);
    if (invalid) return invalid;
    const f = forecast(ctx, input!);
    if (f.rewardPerBuyerDayKobo < MIN_REWARD_PER_BUYER_DAY_KOBO) {
      return error(
        400,
        'rewards_too_low',
        'Offer at least the minimum reward per expected buyer-day',
      );
    }
    if (f.rewardsShareBps < CAMPAIGN_MIN_REWARDS_SHARE_BPS) {
      return error(
        400,
        'rewards_share_too_low',
        'Rewards must be at least the minimum share of spend',
      );
    }
    const brand = ctx.state.brand;
    const c: Campaign = {
      id: `campaign-${ctx.state.campaigns.length + 1}`,
      clientCampaignId: input!.clientCampaignId,
      brandId: brand.id,
      brandName: brand.name,
      name: input!.name.trim(),
      type: input!.type,
      productIds: input!.productIds,
      cities: input!.cities,
      startsOn: input!.startsOn,
      endsOn: input!.endsOn,
      shopperPointsPerUnit: input!.shopperPointsPerUnit,
      merchantBonusPerUnitKobo: input!.merchantBonusPerUnitKobo,
      budgetKobo: input!.budgetKobo,
      setupFeeKobo: CAMPAIGN_SETUP_FEE_KOBO,
      status: 'draft',
      fccpcCertificate: null,
      forecast: f,
      spentKobo: 0,
      refundedKobo: null,
      createdAt: ctx.now.toISOString(),
    };
    ctx.state.campaigns.push(c);
    return ok(c, 201);
  },

  listCampaigns: (ctx) => {
    const refused = brandOnly(ctx);
    if (refused) return refused;
    return ok({
      items: [...ctx.state.campaigns]
        .reverse()
        .map((c) => settleCampaign(ctx, c)),
    });
  },

  getCampaign: (ctx) => {
    const c = ctx.state.campaigns.find((x) => x.id === ctx.params.campaignId);
    return c && ctx.user === 'brand'
      ? ok(settleCampaign(ctx, c))
      : error(404, 'not_found', 'No such campaign');
  },

  addCampaignCertificate: (ctx) =>
    brandAction(ctx, ['draft'], (c) => {
      const number = (ctx.body as S['FccpcCertificate'] | null)
        ?.certificateNumber;
      if (typeof number !== 'string' || number.trim().length < 4) {
        return error(
          400,
          'invalid_certificate',
          'Enter the FCCPC certificate number',
        );
      }
      c.fccpcCertificate = number.trim();
      return null;
    }),

  launchCampaign: (ctx) =>
    brandAction(ctx, ['draft'], (c) => {
      if (!c.fccpcCertificate)
        return error(
          409,
          'certificate_required',
          'Add the FCCPC certificate first',
        );
      const wallet = ctx.state.brand.wallet;
      if (wallet.balanceKobo < c.budgetKobo + c.setupFeeKobo) {
        return error(
          409,
          'wallet_too_low',
          'Fund the wallet with the budget and setup fee first',
        );
      }
      wallet.balanceKobo -= c.budgetKobo + c.setupFeeKobo;
      c.status = 'scheduled';
      settleCampaign(ctx, c);
      return null;
    }),

  pauseCampaign: (ctx) =>
    brandAction(ctx, ['live'], (c) => {
      c.status = 'paused';
      return null;
    }),

  resumeCampaign: (ctx) =>
    brandAction(ctx, ['paused'], (c) => {
      c.status = 'live';
      return null;
    }),

  endCampaign: (ctx) =>
    brandAction(ctx, ['draft', 'scheduled', 'live', 'paused'], (c) => {
      if (c.status === 'draft') {
        c.status = 'ended';
        c.refundedKobo = 0;
        return null;
      }
      finish(ctx, c, 'ended');
      return null;
    }),

  getBrandWallet: (ctx) => {
    const refused = brandOnly(ctx);
    if (refused) return refused;
    const { id, wallet } = ctx.state.brand;
    const committedKobo = ctx.state.campaigns
      .map((c) => settleCampaign(ctx, c))
      .filter(
        (c) =>
          c.status === 'scheduled' ||
          c.status === 'live' ||
          c.status === 'paused',
      )
      .reduce((sum, c) => sum + unspent(c), 0);
    return ok({ brandId: id, ...wallet, committedKobo });
  },
};
