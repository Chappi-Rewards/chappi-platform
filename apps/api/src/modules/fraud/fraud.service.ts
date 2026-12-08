import { performance } from 'node:perf_hooks';
import type { Pool, PoolClient } from 'pg';
import {
  CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS,
  CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS,
  MERCHANT_BASELINE_WEEKS,
  MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER,
  PHONE_REWARDED_STORES_PER_DAY,
} from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;

// The rules' names, as ops staff see them on a case.
export type FraudRule =
  | 'shopper_unit_limit'
  | 'phone_rewarded_at_too_many_stores'
  | 'product_weekly_sales_above_baseline'
  | 'units_above_recorded_stock';

// A sale as Verification publishes it in sale.verified.
export interface VerifiedSale {
  saleId: string;
  storeId: string;
  shopperId: string;
  method: string;
  paymentConfirmed: boolean;
  totalKobo: number;
  soldAt: string;
  verifiedAt: string;
  lines: {
    productId: string;
    quantity: number;
    campaignEligible: boolean;
    gtin: string | null;
  }[];
}

export interface SaleCheck {
  outcome: 'clean' | 'flagged';
  reasons: FraudRule[];
  details: string[];
  durationMs: number;
}

export interface FraudDependencies {
  pool: Pool;
  // Recorded stock of each product before the sale (Offers and stock).
  stock: {
    stockBefore(
      db: Db,
      storeId: string,
      saleId: string,
      productIds: string[],
    ): Promise<Map<string, number>>;
  };
}

const RULE_VERSION = 1;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const LAGOS_OFFSET_MS = 3_600_000;
const BASELINE_MS = MERCHANT_BASELINE_WEEKS * WEEK_MS;

// The Lagos calendar day holding a moment (Lagos is UTC+1 all year).
function lagosDay(at: Date): { start: Date; end: Date; label: string } {
  const start =
    Math.floor((at.getTime() + LAGOS_OFFSET_MS) / DAY_MS) * DAY_MS -
    LAGOS_OFFSET_MS;
  return {
    start: new Date(start),
    end: new Date(start + DAY_MS),
    label: new Date(start + LAGOS_OFFSET_MS).toISOString().slice(0, 10),
  };
}

// The fraud limits (model.md, Fraud limits), applied to every verified sale as Verification
// publishes it. Fraud keeps its own history of verified lines; only clean sales count as
// rewarded. A flagged sale gets no campaign rewards and goes on its store's case.
export class FraudService {
  constructor(private readonly deps: FraudDependencies) {}

  async check(client: PoolClient, sale: VerifiedSale): Promise<SaleCheck> {
    const started = performance.now();
    const earlier = await client.query<{
      outcome: 'clean' | 'flagged';
      reasons: FraudRule[];
      details: { detail: string }[];
      duration_ms: number;
    }>(
      'SELECT outcome, reasons, details, duration_ms FROM risk.sale_checks WHERE sale_id = $1',
      [sale.saleId],
    );
    if (earlier.rows[0]) {
      const row = earlier.rows[0];
      return {
        outcome: row.outcome,
        reasons: row.reasons,
        details: row.details.map((d) => d.detail),
        durationMs: row.duration_ms,
      };
    }
    // One sale at a time per shopper and per store, always in that order.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('risk:shopper:' || $1, 0)),
              pg_advisory_xact_lock(hashtextextended('risk:store:' || $2, 0))`,
      [sale.shopperId, sale.storeId],
    );
    const soldAt = new Date(sale.soldAt);
    const units = new Map<string, number>();
    const campaignUnits = new Map<string, number>();
    for (const line of sale.lines) {
      units.set(
        line.productId,
        (units.get(line.productId) ?? 0) + line.quantity,
      );
      if (line.campaignEligible)
        campaignUnits.set(
          line.productId,
          (campaignUnits.get(line.productId) ?? 0) + line.quantity,
        );
    }
    const flags: { rule: FraudRule; detail: string }[] = [
      ...(await this.shopperLimits(client, sale, soldAt, campaignUnits)),
      ...(await this.phoneLimit(client, sale, soldAt)),
      ...(await this.merchantLimit(client, sale, soldAt, units)),
      ...(await this.stockLimit(client, sale, units)),
    ];
    const reasons = [...new Set(flags.map((f) => f.rule))];
    const outcome = reasons.length ? 'flagged' : 'clean';
    const durationMs = Math.round(performance.now() - started);

    await client.query(
      `INSERT INTO risk.sale_checks (sale_id, outcome, reasons, rule_version, duration_ms, store_id, details, payment_confirmed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        sale.saleId,
        outcome,
        reasons,
        RULE_VERSION,
        durationMs,
        sale.storeId,
        JSON.stringify(flags),
        sale.paymentConfirmed,
      ],
    );
    await client.query(
      `INSERT INTO risk.sale_units (sale_id, line_no, store_id, shopper_id, product_id, units, campaign_eligible, sold_at, outcome)
       SELECT $1, n, $2, $3, l.product_id, l.units, l.eligible, $4, $5
       FROM unnest($6::uuid[], $7::int[], $8::boolean[]) WITH ORDINALITY AS l(product_id, units, eligible, n)`,
      [
        sale.saleId,
        sale.storeId,
        sale.shopperId,
        soldAt,
        outcome,
        sale.lines.map((l) => l.productId),
        sale.lines.map((l) => l.quantity),
        sale.lines.map((l) => l.campaignEligible),
      ],
    );
    await publishEvent(client, {
      schema: 'risk',
      aggregateType: 'sale',
      aggregateId: sale.saleId,
      eventType: outcome === 'flagged' ? 'sale.flagged' : 'sale.cleared',
      payload: {
        saleId: sale.saleId,
        storeId: sale.storeId,
        shopperId: sale.shopperId,
        totalKobo: sale.totalKobo,
        soldAt: sale.soldAt,
        reasons,
      },
    });
    if (outcome === 'flagged') await this.addToCase(client, sale, reasons);
    return {
      outcome,
      reasons,
      details: flags.map((f) => f.detail),
      durationMs,
    };
  }

  // Whether a checked sale is clean (it may earn campaign rewards) or flagged; null if not yet checked.
  async outcome(db: Db, saleId: string): Promise<'clean' | 'flagged' | null> {
    const found = await db.query<{ outcome: 'clean' | 'flagged' }>(
      'SELECT outcome FROM risk.sale_checks WHERE sale_id = $1',
      [saleId],
    );
    return found.rows[0]?.outcome ?? null;
  }

  // Payments confirmed the sale after it was checked: evidence for its store's cases.
  async paymentConfirmed(client: PoolClient, saleId: string): Promise<void> {
    await client.query(
      'UPDATE risk.sale_checks SET payment_confirmed = true WHERE sale_id = $1',
      [saleId],
    );
  }

  // At most 3 rewarded units of one campaign product a day and 10 in any 7 days per shopper.
  private async shopperLimits(
    client: PoolClient,
    sale: VerifiedSale,
    soldAt: Date,
    campaignUnits: Map<string, number>,
  ) {
    if (campaignUnits.size === 0) return [];
    const day = lagosDay(soldAt);
    const weekStart = new Date(soldAt.getTime() - WEEK_MS);
    const found = await client.query<{
      product_id: string;
      day_units: number;
      week_units: number;
    }>(
      `SELECT product_id,
              coalesce(sum(units) FILTER (WHERE sold_at >= $3 AND sold_at < $4), 0)::int AS day_units,
              coalesce(sum(units) FILTER (WHERE sold_at > $5 AND sold_at <= $6), 0)::int AS week_units
       FROM risk.sale_units
       WHERE shopper_id = $1 AND product_id = ANY($2::uuid[]) AND outcome = 'clean' AND campaign_eligible
         AND sold_at >= least($3, $5) AND sold_at < greatest($4, $6)
       GROUP BY product_id`,
      [
        sale.shopperId,
        [...campaignUnits.keys()],
        day.start,
        day.end,
        weekStart,
        soldAt,
      ],
    );
    const before = new Map(found.rows.map((r) => [r.product_id, r]));
    const flags: { rule: FraudRule; detail: string }[] = [];
    for (const [productId, count] of campaignUnits) {
      const dayTotal = (before.get(productId)?.day_units ?? 0) + count;
      const weekTotal = (before.get(productId)?.week_units ?? 0) + count;
      if (dayTotal > CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS) {
        flags.push({
          rule: 'shopper_unit_limit',
          detail: `The shopper reached ${dayTotal} units of product ${productId} on ${day.label}; the limit is ${CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS} a day`,
        });
      }
      if (weekTotal > CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS) {
        flags.push({
          rule: 'shopper_unit_limit',
          detail: `The shopper reached ${weekTotal} units of product ${productId} in 7 days; the limit is ${CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS}`,
        });
      }
    }
    return flags;
  }

  // One phone number rewarded at no more than 2 stores a day.
  private async phoneLimit(
    client: PoolClient,
    sale: VerifiedSale,
    soldAt: Date,
  ) {
    const day = lagosDay(soldAt);
    const found = await client.query<{ stores: number }>(
      `SELECT count(DISTINCT store_id)::int AS stores FROM risk.sale_units
       WHERE shopper_id = $1 AND outcome = 'clean' AND sold_at >= $2 AND sold_at < $3 AND store_id <> $4`,
      [sale.shopperId, day.start, day.end, sale.storeId],
    );
    const stores = found.rows[0].stores + 1;
    if (stores <= PHONE_REWARDED_STORES_PER_DAY) return [];
    return [
      {
        rule: 'phone_rewarded_at_too_many_stores' as const,
        detail: `The shopper's phone was rewarded at ${stores} stores on ${day.label}; the limit is ${PHONE_REWARDED_STORES_PER_DAY}`,
      },
    ];
  }

  // Rewarded units of a product capped at 3 times the store's normal weekly sales of it, from
  // its first 4 weeks on Chappi. Until those weeks have passed, or for a product the store did
  // not sell in them, there is no baseline to cap against.
  private async merchantLimit(
    client: PoolClient,
    sale: VerifiedSale,
    soldAt: Date,
    units: Map<string, number>,
  ) {
    await this.ensureBaseline(client, sale.storeId, soldAt);
    const productIds = [...units.keys()];
    const found = await client.query<{
      product_id: string;
      weekly: string;
      sold: number;
    }>(
      `SELECT b.product_id, b.weekly_units AS weekly,
              coalesce((SELECT sum(u.units) FROM risk.sale_units u
                         WHERE u.store_id = b.store_id AND u.product_id = b.product_id AND u.outcome = 'clean'
                           AND u.sold_at > $3 AND u.sold_at <= $4), 0)::int AS sold
       FROM risk.store_baselines b WHERE b.store_id = $1 AND b.product_id = ANY($2::uuid[]) AND b.weekly_units > 0`,
      [sale.storeId, productIds, new Date(soldAt.getTime() - WEEK_MS), soldAt],
    );
    const flags: { rule: FraudRule; detail: string }[] = [];
    for (const row of found.rows) {
      const weekly = Number(row.weekly);
      const cap = weekly * MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER;
      const total = row.sold + (units.get(row.product_id) ?? 0);
      if (total > cap) {
        flags.push({
          rule: 'product_weekly_sales_above_baseline',
          detail: `The store reached ${total} units of product ${row.product_id} in 7 days; the cap is ${cap} (${MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER} times its weekly baseline of ${weekly})`,
        });
      }
    }
    return flags;
  }

  // A store cannot claim more units than its recorded stock.
  private async stockLimit(
    client: PoolClient,
    sale: VerifiedSale,
    units: Map<string, number>,
  ) {
    const stock = await this.deps.stock.stockBefore(
      client,
      sale.storeId,
      sale.saleId,
      [...units.keys()],
    );
    const flags: { rule: FraudRule; detail: string }[] = [];
    for (const [productId, count] of units) {
      const recorded = stock.get(productId) ?? 0;
      if (count > recorded) {
        flags.push({
          rule: 'units_above_recorded_stock',
          detail: `The sale claims ${count} units of product ${productId}; recorded stock was ${recorded}`,
        });
      }
    }
    return flags;
  }

  // The store's first sale, and once 4 weeks have passed since it, the weekly baseline of each
  // product sold in those weeks (clean sales only).
  private async ensureBaseline(
    client: PoolClient,
    storeId: string,
    soldAt: Date,
  ): Promise<void> {
    const found = await client.query<{
      first_sale_at: Date;
      baseline_computed_at: Date | null;
    }>(
      'SELECT first_sale_at, baseline_computed_at FROM risk.store_firsts WHERE store_id = $1',
      [storeId],
    );
    let first = found.rows[0]?.first_sale_at;
    if (!found.rows[0]) {
      const history = await client.query<{ first: Date | null }>(
        'SELECT min(sold_at) AS first FROM risk.sale_units WHERE store_id = $1',
        [storeId],
      );
      first =
        history.rows[0].first && history.rows[0].first < soldAt
          ? history.rows[0].first
          : soldAt;
      await client.query(
        'INSERT INTO risk.store_firsts (store_id, first_sale_at) VALUES ($1, $2)',
        [storeId, first],
      );
    }
    if (
      found.rows[0]?.baseline_computed_at ||
      !first ||
      soldAt.getTime() < first.getTime() + BASELINE_MS
    )
      return;
    const to = new Date(first.getTime() + BASELINE_MS);
    await client.query(
      `INSERT INTO risk.store_baselines (store_id, product_id, weekly_units, computed_from, computed_to)
       SELECT $1, product_id, sum(units)::numeric / $4, platform.lagos_date($2), platform.lagos_date($3)
       FROM risk.sale_units
       WHERE store_id = $1 AND outcome = 'clean' AND sold_at >= $2 AND sold_at < $3
       GROUP BY product_id
       ON CONFLICT (store_id, product_id) DO NOTHING`,
      [storeId, first, to, MERCHANT_BASELINE_WEEKS],
    );
    await client.query(
      'UPDATE risk.store_firsts SET baseline_computed_at = now() WHERE store_id = $1',
      [storeId],
    );
  }

  // One open case per flagged store; each flagged sale is evidence on it.
  private async addToCase(
    client: PoolClient,
    sale: VerifiedSale,
    reasons: FraudRule[],
  ): Promise<void> {
    await client.query(
      `INSERT INTO risk.cases (subject_type, subject_id) VALUES ('store', $1)
       ON CONFLICT (subject_type, subject_id) WHERE status = 'open' DO NOTHING`,
      [sale.storeId],
    );
    const open = await client.query<{ id: string }>(
      `SELECT id FROM risk.cases WHERE subject_type = 'store' AND subject_id = $1 AND status = 'open'`,
      [sale.storeId],
    );
    await client.query(
      `INSERT INTO risk.case_evidence (case_id, kind, ref, note) VALUES ($1, 'flagged_sale', $2, $3)`,
      [open.rows[0].id, sale.saleId, reasons.join(', ')],
    );
  }
}
