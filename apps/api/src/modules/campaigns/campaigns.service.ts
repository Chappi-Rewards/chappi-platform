import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  BONUS_HOLD_DAYS,
  CAMPAIGN_HOLDOUT_BPS,
  CAMPAIGN_MIN_REWARDS_SHARE_BPS,
  CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS,
  CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS,
  CAMPAIGN_SETUP_FEE_KOBO,
  CAMPAIGN_UNITS_PER_100_BUYER_DAYS,
  MIN_REWARD_PER_BUYER_DAY_KOBO,
  POINT_VALUE_KOBO,
  PRIVACY_AGGREGATE_MIN_SHOPPERS,
  VERIFIED_BUYER_FEE_KOBO,
} from '../../../../../packages/config/params.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;
type City = 'abuja' | 'kaduna' | 'kano';
type Status = 'draft' | 'scheduled' | 'live' | 'paused' | 'ended' | 'exhausted' | 'cancelled';
type Account =
  | { ownerType: 'brand'; ownerId: string; purpose: 'brand_wallet' }
  | { ownerType: 'merchant'; ownerId: string; purpose: 'merchant_bonus_held' | 'merchant_payable' }
  | { ownerType: 'partner'; purpose: 'cash_at_partner' }
  | { ownerType: 'chappi'; purpose: 'revenue'; revenueLine: 'campaign_setup' | 'verified_buyer_fee' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CITIES: City[] = ['abuja', 'kaduna', 'kano'];
const DAY_MS = 86_400_000;
const ACTIVE: Status[] = ['scheduled', 'live', 'paused'];

export interface CampaignsDependencies {
  pool: Pool;
  // The brands a signed-in user works for (Identity).
  brandsOf: (caller: Caller) => Promise<string[]>;
  // Products the brand has an approved claim on, and its name (Catalogue).
  claims: {
    approvedProducts(db: Db, brandId: string, on: string): Promise<string[]>;
    brandName(db: Db, brandId: string): Promise<string | null>;
  };
  products: { view(db: Db, productId: string): Promise<unknown> };
  // Stores and what they stock (Offers and stock).
  stores: {
    store(db: Db, storeId: string): Promise<{ id: string; city: City; area: string }>;
    storesStocking(db: Db, productIds: string[], cities: string[]): Promise<{ id: string; city: string; area: string }[]>;
  };
  roleAt: (db: Db, caller: Caller, storeId: string) => Promise<string | null>;
  // The products and units on a verified sale (Verification).
  saleLines: (db: Db, saleId: string) => Promise<{ productId: string; quantity: number; campaignEligible: boolean }[]>;
  // The brand's funding account at the partner bank (Payments).
  wallets: { name: string; openWalletAccount(input: { reference: string; accountName: string }): Promise<{ bankName: string; accountNumber: string; accountName: string }> };
  ledger: {
    post(
      client: PoolClient,
      posting: {
        kind: 'fee' | 'campaign_reward' | 'verified_buyer_fee' | 'wallet_funding' | 'bonus_release';
        idempotencyKey: string;
        entries: { account: Account; amountKobo: number; feeScheduleId?: string }[];
        source?: { type: string; id?: string };
        memo?: string;
        occurredAt?: Date;
      },
    ): Promise<{ transactionId: string; replayed: boolean }>;
    issuePoints(
      client: PoolClient,
      request: { shopperId: string; points: number; funder: { type: 'brand'; id: string }; idempotencyKey: string; source?: { type: string; id?: string }; at?: Date },
    ): Promise<{ transactionId: string }>;
    reverse(client: PoolClient, request: { transactionId: string; reason: string; idempotencyKey: string }): Promise<{ transactionId: string }>;
    balance(db: Db, account: Account): Promise<number>;
    feeFor(db: Db, line: 'campaign_setup' | 'verified_buyer_fee', baseKobo: number, at: Date): Promise<{ feeKobo: number; scheduleId: string }>;
  };
  now?: () => Date;
}

// The API's Campaign (packages/contracts).
export interface Campaign {
  id: string;
  clientCampaignId: string;
  brandId: string;
  brandName: string;
  name: string;
  type: 'points_on_purchase';
  productIds: string[];
  cities: City[];
  startsOn: string;
  endsOn: string;
  shopperPointsPerUnit: number;
  merchantBonusPerUnitKobo: number;
  budgetKobo: number;
  setupFeeKobo: number;
  status: Exclude<Status, 'cancelled'>;
  fccpcCertificate: string | null;
  forecast: { matchedStores: number; expectedBuyerDays: number; rewardPerBuyerDayKobo: number; rewardsShareBps: number };
  spentKobo: number;
  refundedKobo: number | null;
  createdAt: string;
}

interface Row {
  id: string;
  client_campaign_id: string | null;
  brand_id: string;
  name: string;
  status: Status;
  starts_on: string;
  ends_on: string;
  cities: City[];
  shopper_points_per_unit: number;
  merchant_bonus_kobo_per_unit: string;
  budget_kobo: string;
  setup_fee_kobo: string;
  fccpc_certificate_ref: string | null;
  spent_kobo: string;
  refunded_kobo: string | null;
  created_at: Date;
  product_ids: string[];
}

const COLUMNS = `c.id, c.client_campaign_id, c.brand_id, c.name, c.status, c.cities, c.shopper_points_per_unit,
  c.merchant_bonus_kobo_per_unit, c.budget_kobo, c.setup_fee_kobo, c.fccpc_certificate_ref, c.spent_kobo,
  c.refunded_kobo, c.created_at,
  to_char((c.starts_at AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS starts_on,
  to_char((c.ends_at AT TIME ZONE 'Africa/Lagos')::date - 1, 'YYYY-MM-DD') AS ends_on,
  coalesce((SELECT array_agg(p.product_id ORDER BY p.product_id) FROM campaigns.campaign_products p WHERE p.campaign_id = c.id), '{}') AS product_ids`;

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

export function lagosDate(at: Date): string {
  return new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);
}

const wholeKobo = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

// The reward a brand gives per expected buyer-day, and its share of what each buyer-day costs
// (revenue rule 4: at least MIN_REWARD_PER_BUYER_DAY_KOBO and CAMPAIGN_MIN_REWARDS_SHARE_BPS).
export function rewardTerms(shopperPointsPerUnit: number, merchantBonusPerUnitKobo: number): { rewardPerBuyerDayKobo: number; rewardsShareBps: number } {
  const perUnit = shopperPointsPerUnit * POINT_VALUE_KOBO + merchantBonusPerUnitKobo;
  const rewardPerBuyerDayKobo = Math.floor((perUnit * CAMPAIGN_UNITS_PER_100_BUYER_DAYS) / 100);
  const cost = rewardPerBuyerDayKobo + VERIFIED_BUYER_FEE_KOBO;
  return { rewardPerBuyerDayKobo, rewardsShareBps: Math.floor((rewardPerBuyerDayKobo * 10_000) / cost) };
}

// CAMPAIGN_HOLDOUT_BPS of the matched stores sit out, in a fixed order per campaign, and never a
// store that sat out the brand's previous campaign while another can.
export function pickHoldout(campaignId: string, storeIds: string[], previous: string[]): string[] {
  const count = Math.floor((storeIds.length * CAMPAIGN_HOLDOUT_BPS) / 10_000);
  const hash = (text: string) => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    return h;
  };
  const order = [...storeIds].sort((a, b) => hash(campaignId + a) - hash(campaignId + b));
  return [...order.filter((id) => !previous.includes(id)), ...order.filter((id) => previous.includes(id))].slice(0, count);
}

// Points on purchase campaigns (flows/campaign.md): a brand sets one up on products it has
// claimed, adds its FCCPC certificate, funds its wallet and launches; matched stores join, and
// each verified sale of the product pays brand points to the shopper, a held bonus to the store
// and the verified-buyer fee once per shopper per campaign per day, from the budget.
export class Campaigns {
  constructor(private readonly deps: CampaignsDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private wallet(brandId: string): Account {
    return { ownerType: 'brand', ownerId: brandId, purpose: 'brand_wallet' };
  }

  private async brandOf(caller: Caller): Promise<string> {
    const brands = await this.deps.brandsOf(caller);
    if (!brands[0]) throw failure(403, 'forbidden', 'Only a brand can do this');
    return brands[0];
  }

  // Dates decide whether a scheduled campaign is live, or a running one has ended.
  private effective(row: Row, today: string): { status: Status; refunded: number | null } {
    const unspent = Number(row.budget_kobo) - Number(row.spent_kobo);
    if (ACTIVE.includes(row.status) && row.ends_on < today) return { status: 'ended', refunded: unspent };
    if (row.status === 'scheduled' && row.starts_on <= today) return { status: 'live', refunded: null };
    return { status: row.status, refunded: row.refunded_kobo === null ? null : Number(row.refunded_kobo) };
  }

  private async view(db: Db, row: Row): Promise<Campaign> {
    const { status, refunded } = this.effective(row, lagosDate(this.now()));
    const points = row.shopper_points_per_unit;
    const bonus = Number(row.merchant_bonus_kobo_per_unit);
    const terms = rewardTerms(points, bonus);
    const budget = Number(row.budget_kobo);
    const matched = await this.deps.stores.storesStocking(db, row.product_ids, row.cities);
    return {
      id: row.id,
      clientCampaignId: row.client_campaign_id ?? row.id,
      brandId: row.brand_id,
      brandName: (await this.deps.claims.brandName(db, row.brand_id)) ?? '',
      name: row.name,
      type: 'points_on_purchase',
      productIds: row.product_ids,
      cities: row.cities,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      shopperPointsPerUnit: points,
      merchantBonusPerUnitKobo: bonus,
      budgetKobo: budget,
      setupFeeKobo: Number(row.setup_fee_kobo),
      status: status === 'cancelled' ? 'ended' : status,
      fccpcCertificate: row.fccpc_certificate_ref,
      forecast: {
        matchedStores: matched.length,
        expectedBuyerDays: Math.floor(budget / (terms.rewardPerBuyerDayKobo + VERIFIED_BUYER_FEE_KOBO)),
        ...terms,
      },
      spentKobo: Number(row.spent_kobo),
      refundedKobo: refunded,
      createdAt: row.created_at.toISOString(),
    };
  }

  private async row(db: Db, campaignId: string, lock = false): Promise<Row | null> {
    if (!UUID.test(campaignId)) return null;
    const found = await db.query<Row>(`SELECT ${COLUMNS} FROM campaigns.campaigns c WHERE c.id = $1${lock ? ' FOR UPDATE' : ''}`, [campaignId]);
    return found.rows[0] ?? null;
  }

  private async event(client: PoolClient, campaignId: string, eventType: string, payload: Record<string, unknown>): Promise<void> {
    await publishEvent(client, { schema: 'campaigns', aggregateType: 'campaign', aggregateId: campaignId, eventType, payload: { campaignId, ...payload } });
  }

  async create(client: PoolClient, caller: Caller, body: Record<string, unknown>): Promise<{ campaign: Campaign; created: boolean }> {
    const brandId = await this.brandOf(caller);
    const clientId = body.clientCampaignId;
    if (typeof clientId !== 'string' || clientId.length < 8 || clientId.length > 64) {
      throw failure(400, 'invalid_campaign', 'A campaign needs a clientCampaignId and a name');
    }
    const earlier = await client.query<{ id: string }>('SELECT id FROM campaigns.campaigns WHERE brand_id = $1 AND client_campaign_id = $2', [brandId, clientId]);
    if (earlier.rows[0]) return { campaign: await this.view(client, (await this.row(client, earlier.rows[0].id))!), created: false };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 3 || name.length > 120) throw failure(400, 'invalid_campaign', 'A campaign needs a clientCampaignId and a name');
    if (body.type !== 'points_on_purchase') throw failure(400, 'type_not_available', 'Points on purchase campaigns run in the pilot; other types follow');
    const today = lagosDate(this.now());
    const productIds = Array.isArray(body.productIds) ? [...new Set(body.productIds as unknown[])] : [];
    const claimed = await this.deps.claims.approvedProducts(client, brandId, today);
    if (!productIds.length || productIds.some((id) => typeof id !== 'string' || !claimed.includes(id))) {
      throw failure(400, 'unclaimed_product', 'A campaign runs only on products the brand has claimed');
    }
    const cities = Array.isArray(body.cities) ? [...new Set(body.cities as unknown[])] : [];
    if (!cities.length || cities.some((c) => !CITIES.includes(c as City))) throw failure(400, 'invalid_cities', 'Choose Abuja, Kaduna or Kano');
    const { startsOn, endsOn } = body;
    if (typeof startsOn !== 'string' || typeof endsOn !== 'string' || !DATE.test(startsOn) || !DATE.test(endsOn) || startsOn < today || !(endsOn > startsOn)) {
      throw failure(400, 'invalid_dates', 'Start today or later and end after the start');
    }
    const { shopperPointsPerUnit: points, merchantBonusPerUnitKobo: bonus, budgetKobo: budget } = body;
    if (!wholeKobo(points) || !wholeKobo(bonus) || !wholeKobo(budget) || budget < 1) {
      throw failure(400, 'invalid_amounts', 'Rewards and budget must be whole numbers');
    }
    const terms = rewardTerms(points, bonus);
    if (terms.rewardPerBuyerDayKobo < MIN_REWARD_PER_BUYER_DAY_KOBO) {
      throw failure(400, 'rewards_too_low', 'Offer at least the minimum reward per expected buyer-day');
    }
    if (terms.rewardsShareBps < CAMPAIGN_MIN_REWARDS_SHARE_BPS) {
      throw failure(400, 'rewards_share_too_low', 'Rewards must be at least the minimum share of spend');
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO campaigns.campaigns (brand_id, client_campaign_id, name, type, starts_at, ends_at, cities, budget_kobo,
         shopper_points_per_unit, merchant_bonus_kobo_per_unit, expected_units_per_buyer_day, buyer_fee_kobo, setup_fee_kobo,
         min_reward_per_buyer_day_kobo, created_by)
       VALUES ($1, $2, $3, 'points_on_purchase', $4::date::timestamp AT TIME ZONE 'Africa/Lagos',
         ($5::date + 1)::timestamp AT TIME ZONE 'Africa/Lagos', $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [brandId, clientId, name, startsOn, endsOn, cities, budget, points, bonus, CAMPAIGN_UNITS_PER_100_BUYER_DAYS / 100,
        VERIFIED_BUYER_FEE_KOBO, CAMPAIGN_SETUP_FEE_KOBO, MIN_REWARD_PER_BUYER_DAY_KOBO, caller.id],
    );
    const id = inserted.rows[0].id;
    for (const productId of productIds) {
      await client.query('INSERT INTO campaigns.campaign_products (campaign_id, product_id) VALUES ($1, $2)', [id, productId]);
    }
    await this.event(client, id, 'campaign.created', { brandId, budgetKobo: budget });
    return { campaign: await this.view(client, (await this.row(client, id))!), created: true };
  }

  async list(db: Db, caller: Caller): Promise<{ items: Campaign[] }> {
    const brandId = await this.brandOf(caller);
    const found = await db.query<Row>(`SELECT ${COLUMNS} FROM campaigns.campaigns c WHERE c.brand_id = $1 ORDER BY c.created_at DESC, c.id DESC`, [brandId]);
    const items: Campaign[] = [];
    for (const row of found.rows) items.push(await this.view(db, row));
    return { items };
  }

  private async mine(db: Db, caller: Caller, campaignId: string, lock = false): Promise<Row> {
    const brands = await this.deps.brandsOf(caller);
    const row = await this.row(db, campaignId, lock);
    if (!row || !brands.includes(row.brand_id)) throw failure(404, 'not_found', 'No such campaign');
    return row;
  }

  async get(db: Db, caller: Caller, campaignId: string): Promise<Campaign> {
    return this.view(db, await this.mine(db, caller, campaignId));
  }

  // Brings a campaign's stored status up to its dates before a brand acts on it.
  private async settled(client: PoolClient, caller: Caller, campaignId: string, allowed: Status[]): Promise<Row> {
    const row = await this.mine(client, caller, campaignId, true);
    await this.settle(client, row);
    const fresh = (await this.row(client, campaignId))!;
    if (!allowed.includes(fresh.status)) throw failure(409, `campaign_${fresh.status}`, `The campaign is ${fresh.status}`);
    return fresh;
  }

  private async settle(client: PoolClient, row: Row): Promise<void> {
    const { status } = this.effective(row, lagosDate(this.now()));
    if (status === row.status) return;
    if (status === 'ended') return this.finish(client, row, 'ended');
    await client.query(`UPDATE campaigns.campaigns SET status = 'live' WHERE id = $1`, [row.id]);
    await this.event(client, row.id, 'campaign.live', {});
  }

  // Ends or exhausts a campaign: what it has not spent goes back to the brand's free balance.
  private async finish(client: PoolClient, row: Row, status: 'ended' | 'exhausted'): Promise<void> {
    const refunded = row.status === 'draft' ? 0 : Number(row.budget_kobo) - Number(row.spent_kobo);
    await client.query('UPDATE campaigns.campaigns SET status = $2, refunded_kobo = $3 WHERE id = $1', [row.id, status, refunded]);
    await this.event(client, row.id, `campaign.${status}`, { refundedKobo: refunded });
  }

  async addCertificate(client: PoolClient, caller: Caller, campaignId: string, body: Record<string, unknown>): Promise<Campaign> {
    const row = await this.settled(client, caller, campaignId, ['draft']);
    const number = typeof body.certificateNumber === 'string' ? body.certificateNumber.trim() : '';
    if (number.length < 4 || number.length > 64) throw failure(400, 'invalid_certificate', 'Enter the FCCPC certificate number');
    await client.query('UPDATE campaigns.campaigns SET fccpc_certificate_ref = $2 WHERE id = $1', [row.id, number]);
    await this.event(client, row.id, 'campaign.certificate_added', { certificateNumber: number });
    return this.view(client, (await this.row(client, row.id))!);
  }

  async launch(client: PoolClient, caller: Caller, campaignId: string): Promise<Campaign> {
    const row = await this.settled(client, caller, campaignId, ['draft']);
    if (!row.fccpc_certificate_ref) throw failure(409, 'certificate_required', 'Add the FCCPC certificate first');
    const now = this.now();
    if (row.starts_on < lagosDate(now)) throw failure(409, 'invalid_dates', 'The start date has passed; set up the campaign again');
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('campaigns:wallet:' || $1, 0))`, [row.brand_id]);
    const fee = await this.deps.ledger.feeFor(client, 'campaign_setup', 0, now);
    const { balanceKobo } = await this.walletFigures(client, row.brand_id);
    if (balanceKobo < Number(row.budget_kobo) + fee.feeKobo) {
      throw failure(409, 'wallet_too_low', 'Fund the wallet with the budget and setup fee first');
    }
    const wallet = await this.walletRow(client, row.brand_id);
    if (fee.feeKobo > 0) {
      await this.deps.ledger.post(client, {
        kind: 'fee',
        idempotencyKey: `campaign:${row.id}:setup_fee`,
        entries: [
          { account: this.wallet(row.brand_id), amountKobo: fee.feeKobo },
          { account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: 'campaign_setup' }, amountKobo: -fee.feeKobo, feeScheduleId: fee.scheduleId },
        ],
        source: { type: 'campaign', id: row.id },
        occurredAt: now,
      });
    }
    // The comparison group: chosen once, at launch, among the stores matched then.
    const matched = await this.deps.stores.storesStocking(client, row.product_ids, row.cities);
    const previous = await client.query<{ store_id: string }>(
      `SELECT h.store_id FROM campaigns.holdouts h WHERE h.campaign_id = (
         SELECT id FROM campaigns.campaigns WHERE brand_id = $1 AND id <> $2 AND status <> 'draft' AND wallet_account_id IS NOT NULL
         ORDER BY created_at DESC, id DESC LIMIT 1)`,
      [row.brand_id, row.id],
    );
    const holdout = pickHoldout(row.id, matched.map((s) => s.id), previous.rows.map((r) => r.store_id));
    for (const storeId of holdout) {
      await client.query('INSERT INTO campaigns.holdouts (campaign_id, store_id) VALUES ($1, $2)', [row.id, storeId]);
    }
    await client.query(
      `UPDATE campaigns.campaigns SET status = 'scheduled', setup_fee_kobo = $2,
         wallet_account_id = (SELECT id FROM ledger.accounts WHERE owner_type = 'brand' AND owner_id = $3 AND purpose = 'brand_wallet')
       WHERE id = $1`,
      [row.id, fee.feeKobo, row.brand_id],
    );
    await this.event(client, row.id, 'campaign.launched', { setupFeeKobo: fee.feeKobo, holdoutStores: holdout.length, walletAccount: wallet.account_number });
    const launched = (await this.row(client, row.id))!;
    await this.settle(client, launched);
    return this.view(client, (await this.row(client, row.id))!);
  }

  async pause(client: PoolClient, caller: Caller, campaignId: string): Promise<Campaign> {
    const row = await this.settled(client, caller, campaignId, ['live']);
    await client.query(`UPDATE campaigns.campaigns SET status = 'paused' WHERE id = $1`, [row.id]);
    await this.event(client, row.id, 'campaign.paused', {});
    return this.view(client, (await this.row(client, row.id))!);
  }

  async resume(client: PoolClient, caller: Caller, campaignId: string): Promise<Campaign> {
    const row = await this.settled(client, caller, campaignId, ['paused']);
    await client.query(`UPDATE campaigns.campaigns SET status = 'live' WHERE id = $1`, [row.id]);
    await this.event(client, row.id, 'campaign.resumed', {});
    return this.view(client, (await this.row(client, row.id))!);
  }

  async end(client: PoolClient, caller: Caller, campaignId: string): Promise<Campaign> {
    const row = await this.settled(client, caller, campaignId, ['draft', ...ACTIVE]);
    await this.finish(client, row, 'ended');
    return this.view(client, (await this.row(client, row.id))!);
  }

  // The worker's pass: scheduled campaigns go live and running ones end on their dates.
  async settleAll(client: PoolClient): Promise<number> {
    const due = await client.query<Row>(
      `SELECT ${COLUMNS} FROM campaigns.campaigns c
       WHERE (c.status = 'scheduled' AND c.starts_at <= $1) OR (c.status IN ('scheduled', 'live', 'paused') AND c.ends_at <= $1)
       ORDER BY c.id FOR UPDATE SKIP LOCKED`,
      [this.now()],
    );
    for (const row of due.rows) await this.settle(client, row);
    return due.rows.length;
  }

  // Wallet: one standing account per brand at the partner bank, opened on first use.
  // Opens the brand's funding account if it has none (staging demo; the API opens it on first view).
  async openWallet(db: Db, brandId: string): Promise<{ accountNumber: string }> {
    return { accountNumber: (await this.walletRow(db, brandId)).account_number };
  }

  private async walletRow(db: Db, brandId: string): Promise<{ bank_name: string; account_number: string; account_name: string }> {
    const found = await db.query<{ bank_name: string; account_number: string; account_name: string }>(
      'SELECT bank_name, account_number, account_name FROM campaigns.brand_wallets WHERE brand_id = $1',
      [brandId],
    );
    if (found.rows[0]) return found.rows[0];
    const name = (await this.deps.claims.brandName(db, brandId)) ?? 'Brand';
    const opened = await this.deps.wallets.openWalletAccount({ reference: `wallet:${brandId}`, accountName: `${name.toUpperCase()} CAMPAIGN WALLET` });
    const saved = await db.query<{ bank_name: string; account_number: string; account_name: string }>(
      `INSERT INTO campaigns.brand_wallets (brand_id, partner, bank_name, account_number, account_name) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (brand_id) DO UPDATE SET brand_id = excluded.brand_id
       RETURNING bank_name, account_number, account_name`,
      [brandId, this.deps.wallets.name, opened.bankName, opened.accountNumber, opened.accountName],
    );
    return saved.rows[0];
  }

  private async walletFigures(db: Db, brandId: string): Promise<{ balanceKobo: number; committedKobo: number }> {
    const held = -(await this.deps.ledger.balance(db, this.wallet(brandId)));
    const today = lagosDate(this.now());
    const found = await db.query<Row>(`SELECT ${COLUMNS} FROM campaigns.campaigns c WHERE c.brand_id = $1 AND c.status IN ('scheduled', 'live', 'paused')`, [brandId]);
    const committedKobo = found.rows
      .filter((row) => ACTIVE.includes(this.effective(row, today).status))
      .reduce((sum, row) => sum + Number(row.budget_kobo) - Number(row.spent_kobo), 0);
    return { balanceKobo: Math.max(0, held - committedKobo), committedKobo };
  }

  async walletOf(db: Db, caller: Caller): Promise<{ brandId: string; bankName: string; accountNumber: string; accountName: string; balanceKobo: number; committedKobo: number }> {
    const brandId = await this.brandOf(caller);
    const wallet = await this.walletRow(db, brandId);
    return {
      brandId,
      bankName: wallet.bank_name,
      accountNumber: wallet.account_number,
      accountName: wallet.account_name,
      ...(await this.walletFigures(db, brandId)),
    };
  }

  // A transfer into a brand's wallet account (the partner's callback, through Payments).
  async fundWallet(
    client: PoolClient,
    notice: { reference: string; partnerRef: string; amountKobo: number; paidAt: Date; partner: string },
  ): Promise<{ recorded: boolean }> {
    const brandId = notice.reference.slice('wallet:'.length);
    const known = UUID.test(brandId)
      ? await client.query('SELECT 1 FROM campaigns.brand_wallets WHERE brand_id = $1', [brandId])
      : { rows: [] };
    if (!known.rows[0]) throw failure(404, 'not_found', 'No such wallet');
    if (!Number.isSafeInteger(notice.amountKobo) || notice.amountKobo <= 0) throw failure(400, 'invalid_amount', 'The amount must be above zero');
    const seen = await client.query('SELECT 1 FROM campaigns.wallet_fundings WHERE partner = $1 AND partner_ref = $2', [notice.partner, notice.partnerRef]);
    if (seen.rows[0]) return { recorded: false };
    const posted = await this.deps.ledger.post(client, {
      kind: 'wallet_funding',
      idempotencyKey: `wallet:${notice.partner}:${notice.partnerRef}`,
      entries: [
        { account: { ownerType: 'partner', purpose: 'cash_at_partner' }, amountKobo: notice.amountKobo },
        { account: this.wallet(brandId), amountKobo: -notice.amountKobo },
      ],
      source: { type: 'brand', id: brandId },
      occurredAt: notice.paidAt,
    });
    await client.query(
      `INSERT INTO campaigns.wallet_fundings (partner, partner_ref, brand_id, amount_kobo, ledger_transaction_id, received_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [notice.partner, notice.partnerRef, brandId, notice.amountKobo, posted.transactionId, notice.paidAt],
    );
    await publishEvent(client, { schema: 'campaigns', aggregateType: 'brand_wallet', aggregateId: brandId, eventType: 'wallet.funded', payload: { brandId, amountKobo: notice.amountKobo } });
    return { recorded: true };
  }

  // Stores: campaigns a store may join (matched and not held out) or has joined.
  private async matchFor(db: Db, row: Row, storeId: string): Promise<{ matched: boolean; heldOut: boolean; joined: boolean }> {
    const matched = (await this.deps.stores.storesStocking(db, row.product_ids, row.cities)).some((s) => s.id === storeId);
    const held = await db.query('SELECT 1 FROM campaigns.holdouts WHERE campaign_id = $1 AND store_id = $2', [row.id, storeId]);
    const joined = await db.query('SELECT 1 FROM campaigns.campaign_stores WHERE campaign_id = $1 AND store_id = $2 AND opted_in_at IS NOT NULL AND opted_out_at IS NULL', [row.id, storeId]);
    return { matched, heldOut: Boolean(held.rows[0]), joined: Boolean(joined.rows[0]) };
  }

  private async storeView(db: Db, row: Row, storeId: string, joined: boolean) {
    const status = this.effective(row, lagosDate(this.now())).status;
    const sums = await db.query<{ units: string; earned: string; held: string }>(
      `SELECT coalesce(sum(units), 0) AS units, coalesce(sum(merchant_bonus_kobo) FILTER (WHERE status <> 'clawed_back'), 0) AS earned,
              coalesce(sum(merchant_bonus_kobo) FILTER (WHERE status = 'held'), 0) AS held
       FROM campaigns.rewards WHERE campaign_id = $1 AND store_id = $2`,
      [row.id, storeId],
    );
    return {
      campaignId: row.id,
      brandName: (await this.deps.claims.brandName(db, row.brand_id)) ?? '',
      name: row.name,
      productIds: row.product_ids,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      status: (status === 'cancelled' ? 'ended' : status) as 'scheduled' | 'live' | 'paused' | 'ended' | 'exhausted',
      shopperPointsPerUnit: row.shopper_points_per_unit,
      merchantBonusPerUnitKobo: Number(row.merchant_bonus_kobo_per_unit),
      joined,
      unitsSold: Number(sums.rows[0].units),
      bonusEarnedKobo: Number(sums.rows[0].earned),
      bonusHeldKobo: Number(sums.rows[0].held),
    };
  }

  private async storeAccess(db: Db, caller: Caller, storeId: string): Promise<void> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    await this.deps.stores.store(db, storeId);
    if (!(await this.deps.roleAt(db, caller, storeId))) throw failure(403, 'forbidden', 'Not your store');
  }

  async forStore(db: Db, caller: Caller, storeId: string) {
    await this.storeAccess(db, caller, storeId);
    const found = await db.query<Row>(`SELECT ${COLUMNS} FROM campaigns.campaigns c WHERE c.status <> 'draft' ORDER BY c.starts_at DESC, c.id`);
    const items = [];
    for (const row of found.rows) {
      const m = await this.matchFor(db, row, storeId);
      const open = ACTIVE.includes(this.effective(row, lagosDate(this.now())).status);
      if (m.joined || (open && m.matched && !m.heldOut)) items.push(await this.storeView(db, row, storeId, m.joined));
    }
    return { items };
  }

  async join(client: PoolClient, caller: Caller, storeId: string, campaignId: string) {
    await this.storeAccess(client, caller, storeId);
    const row = await this.row(client, campaignId, true);
    if (!row || row.status === 'draft') throw failure(404, 'not_found', 'No such campaign');
    await this.settle(client, row);
    const fresh = (await this.row(client, campaignId))!;
    if (fresh.status !== 'live' && fresh.status !== 'scheduled') throw failure(409, `campaign_${fresh.status}`, `The campaign is ${fresh.status}`);
    const m = await this.matchFor(client, fresh, storeId);
    if (m.heldOut) throw failure(409, 'in_holdout', 'The store sits out this campaign as part of the comparison group');
    if (!m.joined) {
      if (!m.matched) throw failure(409, 'not_matched', 'The store does not have the product in stock');
      await client.query(
        `INSERT INTO campaigns.campaign_stores (campaign_id, store_id, opted_in_at) VALUES ($1, $2, $3)
         ON CONFLICT (campaign_id, store_id) DO UPDATE SET opted_in_at = excluded.opted_in_at, opted_out_at = NULL`,
        [fresh.id, storeId, this.now()],
      );
      await this.event(client, fresh.id, 'campaign.store_joined', { storeId, joinedBy: caller.id });
    }
    return this.storeView(client, fresh, storeId, true);
  }

  // Distributor portal: running campaigns on products it carries, with how many of its shops joined.
  async forDistributor(db: Db, productIds: string[], storeIds: string[]) {
    const today = lagosDate(this.now());
    const found = await db.query<Row>(
      `SELECT ${COLUMNS} FROM campaigns.campaigns c WHERE c.status IN ('scheduled', 'live', 'paused')
       AND EXISTS (SELECT 1 FROM campaigns.campaign_products p WHERE p.campaign_id = c.id AND p.product_id = ANY ($1::uuid[]))
       ORDER BY c.starts_at, c.id`,
      [productIds],
    );
    const items = [];
    for (const row of found.rows) {
      const status = this.effective(row, today).status;
      if (status !== 'scheduled' && status !== 'live' && status !== 'paused') continue;
      const joined = await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM campaigns.campaign_stores WHERE campaign_id = $1 AND store_id = ANY ($2::uuid[])
         AND opted_in_at IS NOT NULL AND opted_out_at IS NULL`,
        [row.id, storeIds],
      );
      items.push({
        campaignId: row.id,
        brandName: (await this.deps.claims.brandName(db, row.brand_id)) ?? '',
        name: row.name,
        productIds: row.product_ids,
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        status,
        storesJoined: Number(joined.rows[0].n),
      });
    }
    return items;
  }

  // Shoppers: live campaigns and the stores taking part.
  async offers(db: Db) {
    const today = lagosDate(this.now());
    const found = await db.query<Row & { store_ids: string[] }>(
      `SELECT ${COLUMNS}, array_agg(s.store_id ORDER BY s.store_id) AS store_ids
       FROM campaigns.campaigns c JOIN campaigns.campaign_stores s ON s.campaign_id = c.id
       WHERE c.status IN ('scheduled', 'live') AND s.opted_in_at IS NOT NULL AND s.opted_out_at IS NULL
       GROUP BY c.id ORDER BY c.ends_at, c.id`,
    );
    const items = [];
    for (const row of found.rows) {
      if (this.effective(row, today).status !== 'live') continue;
      items.push({
        campaignId: row.id,
        brandName: (await this.deps.claims.brandName(db, row.brand_id)) ?? '',
        name: row.name,
        product: await this.deps.products.view(db, row.product_ids[0]),
        shopperPointsPerUnit: row.shopper_points_per_unit,
        endsOn: row.ends_on,
        storeIds: row.store_ids,
      });
    }
    return { items };
  }

  // Flow 1 steps 7 and 8 on a sale Fraud cleared: for each live campaign the store has joined,
  // brand points per unit to the shopper, a held bonus to the store and the verified-buyer fee on
  // the shopper's first rewarded purchase of the day, within the per-shopper unit limits. A
  // campaign that cannot pay a line in full is exhausted.
  async rewardSale(client: PoolClient, sale: { saleId: string; storeId: string; shopperId: string | null; soldAt: string }): Promise<number> {
    if (!sale.shopperId) return 0;
    const shopperId = sale.shopperId;
    const lines = (await this.deps.saleLines(client, sale.saleId)).filter((l) => l.campaignEligible && l.quantity > 0);
    if (!lines.length) return 0;
    const soldAt = new Date(sale.soldAt);
    const date = lagosDate(soldAt);
    const weekStart = lagosDate(new Date(soldAt.getTime() - 6 * DAY_MS));
    const store = await this.deps.stores.store(client, sale.storeId);
    const found = await client.query<Row>(
      `SELECT ${COLUMNS} FROM campaigns.campaigns c
       JOIN campaigns.campaign_stores s ON s.campaign_id = c.id AND s.store_id = $1 AND s.opted_in_at IS NOT NULL AND s.opted_out_at IS NULL
       WHERE c.status IN ('scheduled', 'live') AND c.starts_at <= $2 AND c.ends_at > $2 AND $3 = ANY (c.cities)
         AND NOT EXISTS (SELECT 1 FROM campaigns.holdouts h WHERE h.campaign_id = c.id AND h.store_id = $1)
         AND EXISTS (SELECT 1 FROM campaigns.campaign_products p WHERE p.campaign_id = c.id AND p.product_id = ANY ($4::uuid[]))
       ORDER BY c.id FOR UPDATE OF c`,
      [sale.storeId, soldAt, store.city, lines.map((l) => l.productId)],
    );
    let rewarded = 0;
    for (const campaign of found.rows) {
      let spent = Number(campaign.spent_kobo);
      if (campaign.status === 'scheduled') await this.settle(client, campaign);
      for (const line of lines.filter((l) => campaign.product_ids.includes(l.productId))) {
        const earlier = await client.query<{ today: string; week: string }>(
          `SELECT coalesce(sum(units) FILTER (WHERE business_date = $4), 0) AS today, coalesce(sum(units) FILTER (WHERE business_date >= $5), 0) AS week
           FROM campaigns.rewards WHERE campaign_id = $1 AND customer_user_id = $2 AND product_id = $3 AND status <> 'clawed_back'`,
          [campaign.id, shopperId, line.productId, date, weekStart],
        );
        const units = Math.min(
          line.quantity,
          CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS - Number(earlier.rows[0].today),
          CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS - Number(earlier.rows[0].week),
        );
        if (units <= 0) continue;
        const already = await client.query('SELECT 1 FROM campaigns.rewards WHERE campaign_id = $1 AND sale_id = $2 AND product_id = $3', [campaign.id, sale.saleId, line.productId]);
        if (already.rows[0]) continue;
        const firstToday = await client.query('SELECT 1 FROM campaigns.buyer_days WHERE campaign_id = $1 AND customer_user_id = $2 AND business_date = $3', [campaign.id, shopperId, date]);
        const points = units * campaign.shopper_points_per_unit;
        const bonus = units * Number(campaign.merchant_bonus_kobo_per_unit);
        const fee = firstToday.rows[0] ? null : await this.deps.ledger.feeFor(client, 'verified_buyer_fee', 0, soldAt);
        const cost = points * POINT_VALUE_KOBO + bonus + (fee?.feeKobo ?? 0);
        if (Number(campaign.budget_kobo) - spent < cost) {
          await this.finish(client, { ...campaign, spent_kobo: String(spent), status: 'live' }, 'exhausted');
          break;
        }
        const key = `campaign:${campaign.id}:sale:${sale.saleId}:${line.productId}`;
        const source = { type: 'sale', id: sale.saleId };
        const pointsTx = points > 0
          ? await this.deps.ledger.issuePoints(client, { shopperId, points, funder: { type: 'brand', id: campaign.brand_id }, idempotencyKey: `${key}:points`, source, at: soldAt })
          : null;
        const bonusTx = bonus > 0
          ? await this.deps.ledger.post(client, {
              kind: 'campaign_reward',
              idempotencyKey: `${key}:bonus`,
              entries: [
                { account: this.wallet(campaign.brand_id), amountKobo: bonus },
                { account: { ownerType: 'merchant', ownerId: sale.storeId, purpose: 'merchant_bonus_held' }, amountKobo: -bonus },
              ],
              source,
              occurredAt: soldAt,
            })
          : null;
        if (fee) {
          const feeTx = fee.feeKobo > 0
            ? await this.deps.ledger.post(client, {
                kind: 'verified_buyer_fee',
                idempotencyKey: `campaign:${campaign.id}:buyer:${shopperId}:${date}`,
                entries: [
                  { account: this.wallet(campaign.brand_id), amountKobo: fee.feeKobo },
                  { account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: 'verified_buyer_fee' }, amountKobo: -fee.feeKobo, feeScheduleId: fee.scheduleId },
                ],
                source,
                occurredAt: soldAt,
              })
            : null;
          await client.query(
            `INSERT INTO campaigns.buyer_days (campaign_id, customer_user_id, business_date, first_sale_id, units, fee_kobo, fee_transaction_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [campaign.id, shopperId, date, sale.saleId, units, fee.feeKobo, feeTx?.transactionId ?? null],
          );
        } else {
          await client.query('UPDATE campaigns.buyer_days SET units = units + $4 WHERE campaign_id = $1 AND customer_user_id = $2 AND business_date = $3', [campaign.id, shopperId, date, units]);
        }
        await client.query(
          `INSERT INTO campaigns.rewards (campaign_id, sale_id, product_id, store_id, customer_user_id, units, shopper_points,
             merchant_bonus_kobo, status, hold_until, ledger_transaction_id, bonus_transaction_id, business_date, decided_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [campaign.id, sale.saleId, line.productId, sale.storeId, shopperId, units, points, bonus, bonus > 0 ? 'held' : 'released',
            new Date(soldAt.getTime() + BONUS_HOLD_DAYS * DAY_MS), pointsTx?.transactionId ?? null, bonusTx?.transactionId ?? null, date,
            bonus > 0 ? null : soldAt],
        );
        spent += cost;
        await client.query('UPDATE campaigns.campaigns SET spent_kobo = $2 WHERE id = $1', [campaign.id, spent]);
        await this.event(client, campaign.id, 'campaign.rewarded', { saleId: sale.saleId, storeId: sale.storeId, units, points, bonusKobo: bonus, buyerFeeKobo: fee?.feeKobo ?? 0 });
        rewarded += points;
      }
    }
    return rewarded;
  }

  // Held bonuses whose hold has passed join the store's payable.
  async releaseBonuses(client: PoolClient): Promise<number> {
    const due = await client.query<{ id: string; campaign_id: string; store_id: string; merchant_bonus_kobo: string }>(
      `SELECT id, campaign_id, store_id, merchant_bonus_kobo FROM campaigns.rewards
       WHERE status = 'held' AND hold_until <= $1 ORDER BY hold_until, id LIMIT 500 FOR UPDATE SKIP LOCKED`,
      [this.now()],
    );
    for (const reward of due.rows) {
      const amount = Number(reward.merchant_bonus_kobo);
      const posted = await this.deps.ledger.post(client, {
        kind: 'bonus_release',
        idempotencyKey: `campaign-reward:${reward.id}:release`,
        entries: [
          { account: { ownerType: 'merchant', ownerId: reward.store_id, purpose: 'merchant_bonus_held' }, amountKobo: amount },
          { account: { ownerType: 'merchant', ownerId: reward.store_id, purpose: 'merchant_payable' }, amountKobo: -amount },
        ],
        source: { type: 'campaign_reward', id: reward.id },
      });
      await client.query(`UPDATE campaigns.rewards SET status = 'released', release_transaction_id = $2, decided_at = $3 WHERE id = $1`, [
        reward.id,
        posted.transactionId,
        this.now(),
      ]);
      await this.event(client, reward.campaign_id, 'campaign.bonus_released', { rewardId: reward.id, storeId: reward.store_id, amountKobo: amount });
    }
    return due.rows.length;
  }

  // A reversed or clawed-back sale loses its held bonuses, which go back to the brand's budget.
  async clawBack(client: PoolClient, saleId: string, reason: string): Promise<number> {
    const held = await client.query<{ id: string; campaign_id: string; merchant_bonus_kobo: string; bonus_transaction_id: string }>(
      `SELECT id, campaign_id, merchant_bonus_kobo, bonus_transaction_id FROM campaigns.rewards
       WHERE sale_id = $1 AND status = 'held' ORDER BY id FOR UPDATE`,
      [saleId],
    );
    for (const reward of held.rows) {
      await this.deps.ledger.reverse(client, { transactionId: reward.bonus_transaction_id, reason, idempotencyKey: `campaign-reward:${reward.id}:clawback` });
      await client.query(`UPDATE campaigns.rewards SET status = 'clawed_back', decided_at = $2 WHERE id = $1`, [reward.id, this.now()]);
      await client.query(
        `UPDATE campaigns.campaigns SET spent_kobo = spent_kobo - $2,
           refunded_kobo = CASE WHEN refunded_kobo IS NULL THEN NULL ELSE refunded_kobo + $2 END
         WHERE id = $1`,
        [reward.campaign_id, Number(reward.merchant_bonus_kobo)],
      );
      await this.event(client, reward.campaign_id, 'campaign.bonus_clawed_back', { rewardId: reward.id, saleId, reason });
    }
    return held.rows.length;
  }

  // Results for the brand, withheld below the privacy minimum (PRIVACY_AGGREGATE_MIN_SHOPPERS).
  async results(db: Db, caller: Caller, campaignId: string) {
    const row = await this.mine(db, caller, campaignId);
    const recs = (
      await db.query<{ store_id: string; customer_user_id: string; business_date: string; units: number; shopper_points: string; merchant_bonus_kobo: string }>(
        `SELECT store_id, customer_user_id, to_char(business_date, 'YYYY-MM-DD') AS business_date, units, shopper_points, merchant_bonus_kobo
         FROM campaigns.rewards WHERE campaign_id = $1 AND status <> 'clawed_back'`,
        [row.id],
      )
    ).rows;
    const fees = await db.query<{ total: string }>('SELECT coalesce(sum(fee_kobo), 0) AS total FROM campaigns.buyer_days WHERE campaign_id = $1', [row.id]);
    const group = (records: typeof recs) => {
      const shoppers = new Set(records.map((r) => r.customer_user_id)).size;
      const suppressed = shoppers < PRIVACY_AGGREGATE_MIN_SHOPPERS;
      return {
        shoppers: suppressed ? null : shoppers,
        suppressed,
        verifiedUnits: suppressed ? null : records.reduce((sum, r) => sum + r.units, 0),
        buyerDays: suppressed ? null : new Set(records.map((r) => `${r.customer_user_id}:${r.business_date}`)).size,
      };
    };
    const total = group(recs);
    const days = new Map<string, Set<string>>();
    for (const r of recs) days.set(r.customer_user_id, (days.get(r.customer_user_id) ?? new Set()).add(r.business_date));
    const repeat = [...days.values()].filter((d) => d.size > 1).length;
    const areas = new Map<string, { city: string; area: string; storeIds: string[] }>();
    for (const storeId of new Set(recs.map((r) => r.store_id))) {
      const store = await this.deps.stores.store(db, storeId);
      const key = `${store.city}:${store.area}`;
      const entry = areas.get(key) ?? { city: store.city, area: store.area, storeIds: [] };
      entry.storeIds.push(storeId);
      areas.set(key, entry);
    }
    const joined = await db.query<{ n: string }>('SELECT count(*) AS n FROM campaigns.campaign_stores WHERE campaign_id = $1 AND opted_in_at IS NOT NULL', [row.id]);
    const { status, refunded } = this.effective(row, lagosDate(this.now()));
    const spent = Number(row.spent_kobo);
    const buyerDays = new Set(recs.map((r) => `${r.customer_user_id}:${r.business_date}`)).size;
    return {
      campaignId: row.id,
      minimumShoppers: PRIVACY_AGGREGATE_MIN_SHOPPERS,
      total,
      newShoppers: total.suppressed ? null : days.size - repeat,
      repeatShoppers: total.suppressed ? null : repeat,
      byDay: [...new Set(recs.map((r) => r.business_date))].sort().map((date) => ({ date, ...group(recs.filter((r) => r.business_date === date)) })),
      byArea: [...areas.values()].map((a) => ({ city: a.city, area: a.area, ...group(recs.filter((r) => a.storeIds.includes(r.store_id))) })),
      storesJoined: Number(joined.rows[0].n),
      shopperRewardsKobo: recs.reduce((sum, r) => sum + Number(r.shopper_points) * POINT_VALUE_KOBO, 0),
      merchantBonusesKobo: recs.reduce((sum, r) => sum + Number(r.merchant_bonus_kobo), 0),
      buyerFeesKobo: Number(fees.rows[0].total),
      spentKobo: spent,
      remainingKobo: refunded === null && ACTIVE.concat('draft').includes(status) ? Number(row.budget_kobo) - spent : 0,
      costPerBuyerDayKobo: total.suppressed || buyerDays === 0 ? null : Math.floor(spent / buyerDays),
    };
  }
}
