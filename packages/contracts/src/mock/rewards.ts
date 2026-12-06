import {
  BONUS_HOLD_DAYS,
  CAMPAIGN_HOLDOUT_BPS,
  CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS,
  CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS,
  POINT_VALUE_KOBO,
  PRIVACY_AGGREGATE_MIN_SHOPPERS,
  VERIFIED_BUYER_FEE_KOBO,
} from '../../../config/params.js';
import { finish, settleCampaign } from './campaigns.js';
import { lagosDate } from './fixtures.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

type Campaign = S['Campaign'];
const DAY_MS = 86_400_000;

// One rewarded line: what the brand paid for, unit by unit.
export interface RewardRecord {
  campaignId: string;
  storeId: string;
  shopperId: string;
  productId: string;
  units: number;
  date: string;
  points: number;
  bonusKobo: number;
  buyerFeeKobo: number;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

// CAMPAIGN_HOLDOUT_BPS of matched stores sit out, chosen at random but never the same store twice
// in a row for the same brand.
export function pickHoldout(
  campaignId: string,
  storeIds: string[],
  previous: string[],
): string[] {
  const count = Math.floor((storeIds.length * CAMPAIGN_HOLDOUT_BPS) / 10_000);
  const order = [...storeIds].sort(
    (a, b) => hash(campaignId + a) - hash(campaignId + b),
  );
  const fresh = order.filter((id) => !previous.includes(id));
  return [...fresh, ...order.filter((id) => previous.includes(id))].slice(
    0,
    count,
  );
}

function matchedStores(ctx: Context, c: Campaign): string[] {
  return ctx.state.stores
    .filter(
      (store) =>
        c.cities.includes(store.city) &&
        ctx.state.offers.some(
          (o) =>
            o.storeId === store.id &&
            c.productIds.includes(o.product.id) &&
            o.stock > 0,
        ),
    )
    .map((store) => store.id);
}

function holdoutOf(ctx: Context, c: Campaign): string[] {
  const known = ctx.state.holdouts.get(c.id);
  if (known) return known;
  const chosen = pickHoldout(
    c.id,
    matchedStores(ctx, c),
    ctx.state.brand.lastHoldout,
  );
  ctx.state.holdouts.set(c.id, chosen);
  ctx.state.brand.lastHoldout = chosen;
  return chosen;
}

const joined = (ctx: Context, c: Campaign, storeId: string) =>
  ctx.state.campaignJoins.includes(`${c.id}:${storeId}`);

// Flow 1 steps 7 and 8 for campaign products: brand points to the shopper, a held bonus to the
// store, and one buyer fee per shopper per campaign per day, within the per-shopper unit limits.
export function applyCampaigns(ctx: Context, sale: S['Sale']): void {
  const store = ctx.state.stores.find((s) => s.id === sale.storeId);
  const shopperId = sale.shopperId;
  if (!store || !shopperId) return;
  const date = lagosDate(ctx.now);
  const weekStart = lagosDate(new Date(ctx.now.getTime() - 6 * DAY_MS));
  for (const c of ctx.state.campaigns.map((x) => settleCampaign(ctx, x))) {
    if (
      c.status !== 'live' ||
      !c.cities.includes(store.city) ||
      !joined(ctx, c, store.id)
    )
      continue;
    if (holdoutOf(ctx, c).includes(store.id)) continue;
    for (const line of sale.lines.filter((l) =>
      c.productIds.includes(l.productId),
    )) {
      const mine = ctx.state.rewards.filter(
        (r) =>
          r.campaignId === c.id &&
          r.shopperId === shopperId &&
          r.productId === line.productId,
      );
      const today = mine
        .filter((r) => r.date === date)
        .reduce((sum, r) => sum + r.units, 0);
      const week = mine
        .filter((r) => r.date >= weekStart)
        .reduce((sum, r) => sum + r.units, 0);
      const units = Math.min(
        line.quantity,
        CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS - today,
        CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS - week,
      );
      if (units <= 0) continue;
      const newBuyerDay = !ctx.state.rewards.some(
        (r) =>
          r.campaignId === c.id && r.shopperId === shopperId && r.date === date,
      );
      const points = units * c.shopperPointsPerUnit;
      const bonusKobo = units * c.merchantBonusPerUnitKobo;
      const buyerFeeKobo = newBuyerDay ? VERIFIED_BUYER_FEE_KOBO : 0;
      const cost = points * POINT_VALUE_KOBO + bonusKobo + buyerFeeKobo;
      if (c.budgetKobo - c.spentKobo < cost) {
        finish(ctx, c, 'exhausted');
        break;
      }
      c.spentKobo += cost;
      ctx.state.rewards.push({
        campaignId: c.id,
        storeId: store.id,
        shopperId,
        productId: line.productId,
        units,
        date,
        points,
        bonusKobo,
        buyerFeeKobo,
      });
      sale.brandPointsEarned += points;
      if (shopperId === ctx.state.shopper.id)
        ctx.state.shopper.points += points;
      const releaseOn = lagosDate(
        new Date(ctx.now.getTime() + BONUS_HOLD_DAYS * DAY_MS),
      );
      ctx.state.heldBonuses.push({
        amountKobo: bonusKobo,
        releaseOn,
        campaignId: c.id,
      });
    }
  }
}

// Figures for a set of rewards, withheld below the privacy minimum.
function group(records: RewardRecord[]) {
  const shoppers = new Set(records.map((r) => r.shopperId)).size;
  const suppressed = shoppers < PRIVACY_AGGREGATE_MIN_SHOPPERS;
  return {
    shoppers: suppressed ? null : shoppers,
    suppressed,
    verifiedUnits: suppressed
      ? null
      : records.reduce((sum, r) => sum + r.units, 0),
    buyerDays: suppressed ? null : buyerDaysOf(records),
  };
}

const buyerDaysOf = (records: RewardRecord[]) =>
  new Set(records.map((r) => `${r.shopperId}:${r.date}`)).size;

function storeView(
  ctx: Context,
  c: Campaign,
  storeId: string,
): S['StoreCampaign'] {
  const here = ctx.state.rewards.filter(
    (r) => r.campaignId === c.id && r.storeId === storeId,
  );
  const date = lagosDate(ctx.now);
  return {
    campaignId: c.id,
    brandName: c.brandName,
    name: c.name,
    productIds: c.productIds,
    startsOn: c.startsOn,
    endsOn: c.endsOn,
    status: c.status as S['StoreCampaign']['status'],
    shopperPointsPerUnit: c.shopperPointsPerUnit,
    merchantBonusPerUnitKobo: c.merchantBonusPerUnitKobo,
    joined: joined(ctx, c, storeId),
    unitsSold: here.reduce((sum, r) => sum + r.units, 0),
    bonusEarnedKobo: here.reduce((sum, r) => sum + r.bonusKobo, 0),
    bonusHeldKobo: ctx.state.heldBonuses
      .filter((b) => b.campaignId === c.id && b.releaseOn > date)
      .reduce((sum, b) => sum + b.amountKobo, 0),
  };
}

function storeCampaigns(ctx: Context, storeId: string): Campaign[] {
  return ctx.state.campaigns
    .map((c) => settleCampaign(ctx, c))
    .filter((c) => c.status !== 'draft')
    .filter(
      (c) =>
        joined(ctx, c, storeId) ||
        (matchedStores(ctx, c).includes(storeId) &&
          !holdoutOf(ctx, c).includes(storeId)),
    );
}

export const rewardsHandlers: Record<string, Handler> = {
  listStoreCampaigns: (ctx) => {
    const { storeId } = ctx.params;
    if (ctx.user !== 'merchant')
      return error(403, 'forbidden', 'Only the store can see its campaigns');
    if (!ctx.state.stores.some((s) => s.id === storeId))
      return error(404, 'not_found', 'No such store');
    if (!ctx.state.me.storeIds.includes(storeId))
      return error(403, 'forbidden', 'Not your store');
    return ok({
      items: storeCampaigns(ctx, storeId).map((c) =>
        storeView(ctx, c, storeId),
      ),
    });
  },

  joinCampaign: (ctx) => {
    const { storeId, campaignId } = ctx.params;
    if (ctx.user !== 'merchant')
      return error(403, 'forbidden', 'Only the store can join');
    if (!ctx.state.me.storeIds.includes(storeId))
      return error(403, 'forbidden', 'Not your store');
    const c = ctx.state.campaigns.find((x) => x.id === campaignId);
    if (!c || c.status === 'draft')
      return error(404, 'not_found', 'No such campaign');
    settleCampaign(ctx, c);
    if (c.status !== 'live' && c.status !== 'scheduled')
      return error(409, `campaign_${c.status}`, `The campaign is ${c.status}`);
    if (!matchedStores(ctx, c).includes(storeId))
      return error(
        409,
        'not_matched',
        'The store does not stock this product in stock',
      );
    if (holdoutOf(ctx, c).includes(storeId))
      return error(
        409,
        'in_holdout',
        'The store sits out this campaign as part of the comparison group',
      );
    if (!joined(ctx, c, storeId))
      ctx.state.campaignJoins.push(`${c.id}:${storeId}`);
    return ok(storeView(ctx, c, storeId));
  },

  getCampaignResults: (ctx) => {
    const c = ctx.state.campaigns.find((x) => x.id === ctx.params.campaignId);
    if (!c || ctx.user !== 'brand')
      return error(404, 'not_found', 'No such campaign');
    settleCampaign(ctx, c);
    const recs = ctx.state.rewards.filter((r) => r.campaignId === c.id);
    const total = group(recs);
    const rawBuyerDays = buyerDaysOf(recs);
    const dates = [...new Set(recs.map((r) => r.date))].sort();
    const areaOf = (storeId: string) =>
      ctx.state.stores.find((s) => s.id === storeId)!;
    const areas = [
      ...new Map(
        recs.map((r) => [areaOf(r.storeId).area, areaOf(r.storeId)]),
      ).values(),
    ];
    const perShopperDates = new Map<string, Set<string>>();
    for (const r of recs)
      perShopperDates.set(
        r.shopperId,
        (perShopperDates.get(r.shopperId) ?? new Set()).add(r.date),
      );
    const repeat = [...perShopperDates.values()].filter(
      (d) => d.size > 1,
    ).length;
    const sum = (pick: (r: RewardRecord) => number) =>
      recs.reduce((acc, r) => acc + pick(r), 0);
    return ok({
      campaignId: c.id,
      minimumShoppers: PRIVACY_AGGREGATE_MIN_SHOPPERS,
      total,
      newShoppers: total.suppressed ? null : perShopperDates.size - repeat,
      repeatShoppers: total.suppressed ? null : repeat,
      byDay: dates.map((date) => {
        const g = group(recs.filter((r) => r.date === date));
        return { date, ...g };
      }),
      byArea: areas.map((store) => {
        const g = group(
          recs.filter((r) => areaOf(r.storeId).area === store.area),
        );
        return { city: store.city, area: store.area, ...g };
      }),
      storesJoined: ctx.state.campaignJoins.filter((j) =>
        j.startsWith(`${c.id}:`),
      ).length,
      shopperRewardsKobo: sum((r) => r.points * POINT_VALUE_KOBO),
      merchantBonusesKobo: sum((r) => r.bonusKobo),
      buyerFeesKobo: sum((r) => r.buyerFeeKobo),
      spentKobo: c.spentKobo,
      remainingKobo: c.refundedKobo === null ? c.budgetKobo - c.spentKobo : 0,
      costPerBuyerDayKobo:
        total.suppressed || rawBuyerDays === 0
          ? null
          : Math.floor(c.spentKobo / rawBuyerDays),
    });
  },

  listShopperOffers: (ctx) => {
    const items = ctx.state.campaigns
      .map((c) => settleCampaign(ctx, c))
      .filter((c) => c.status === 'live')
      .map((c) => ({
        campaign: c,
        storeIds: ctx.state.campaignJoins
          .filter((j) => j.startsWith(`${c.id}:`))
          .map((j) => j.slice(c.id.length + 1))
          .filter((id) => !holdoutOf(ctx, c).includes(id)),
      }))
      .filter(({ storeIds }) => storeIds.length > 0)
      .map(({ campaign: c, storeIds }) => ({
        campaignId: c.id,
        brandName: c.brandName,
        name: c.name,
        product: ctx.state.products.find((p) => p.id === c.productIds[0])!,
        shopperPointsPerUnit: c.shopperPointsPerUnit,
        endsOn: c.endsOn,
        storeIds,
      }));
    return ok({ items });
  },
};
