import type { Pool, PoolClient } from 'pg';
import * as params from '../../../../../packages/config/params.js';

// The price of each revenue line, from params.ts (rule 17). Lines priced later in the plan, such
// as promoted listings, have no schedule until params.ts gives them a price.
export type Price = { rateBps: number } | { flatKobo: number };

export const FEE_PARAMS: Record<string, Price> = {
  rewards_fee: { rateBps: params.REWARDS_FEE_BPS },
  order_commission: { rateBps: params.ONLINE_ORDER_COMMISSION_BPS },
  collections: { rateBps: params.COLLECTIONS_FEE_BPS },
  bills_airtime: { rateBps: params.BILLS_COMMISSION_BPS },
  restock_routing: { rateBps: params.RESTOCK_ROUTING_FEE_BPS },
  catalogue_claim: { flatKobo: params.CATALOGUE_CLAIM_ANNUAL_KOBO },
  verified_buyer_fee: { flatKobo: params.VERIFIED_BUYER_FEE_KOBO },
  campaign_setup: { flatKobo: params.CAMPAIGN_SETUP_FEE_KOBO },
  pro_plan: { flatKobo: params.PRO_PLAN_MONTHLY_KOBO },
  sellout_reports: { flatKobo: params.SELLOUT_REPORT_MONTHLY_CATEGORY_KOBO },
  credit_referral: { rateBps: params.CREDIT_REFERRAL_BPS },
  supply_margin: { rateBps: params.SUPPLY_MIN_MARGIN_BPS },
};

export interface FeeSchedule {
  id: string;
  line: string;
  version: number;
  rateBps: number | null;
  flatKobo: number | null;
  validFrom: string;
}

interface Row {
  id: string;
  line: string;
  version: number;
  rate_bps: number | null;
  flat_kobo: string | null;
  valid_from: Date;
}

const toSchedule = (row: Row): FeeSchedule => ({
  id: row.id,
  line: row.line,
  version: row.version,
  rateBps: row.rate_bps,
  flatKobo: row.flat_kobo === null ? null : Number(row.flat_kobo),
  validFrom: row.valid_from.toISOString(),
});

async function current(db: Pool | PoolClient, line: string, at: Date): Promise<Row | undefined> {
  const found = await db.query<Row>(
    `SELECT id, line, version, rate_bps, flat_kobo, valid_from FROM ledger.fee_schedules
     WHERE line = $1 AND valid_from <= $2 AND (valid_to IS NULL OR valid_to > $2)`,
    [line, at],
  );
  return found.rows[0];
}

export async function feeSchedule(db: Pool | PoolClient, line: string, at: Date): Promise<FeeSchedule> {
  const row = await current(db, line, at);
  if (!row) throw new Error(`No fee schedule for ${line} at ${at.toISOString()}`);
  return toSchedule(row);
}

// Opens a new version for every line whose price differs from params.ts at this moment. The old
// version ends at that moment; a new one ends where any later version begins, so versions never
// overlap. Run at startup, inside one transaction.
export async function syncFeeSchedules(
  client: PoolClient,
  at: Date,
  prices: Record<string, Price> = FEE_PARAMS,
): Promise<{ line: string; version: number }[]> {
  const opened: { line: string; version: number }[] = [];
  for (const [line, price] of Object.entries(prices)) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`fee_schedule:${line}`]);
    const row = await current(client, line, at);
    const rate = 'rateBps' in price ? price.rateBps : null;
    const flat = 'flatKobo' in price ? price.flatKobo : null;
    if (row && row.rate_bps === rate && (row.flat_kobo === null ? null : Number(row.flat_kobo)) === flat) continue;
    if (row) await client.query('UPDATE ledger.fee_schedules SET valid_to = $2 WHERE id = $1', [row.id, at]);
    const inserted = await client.query<{ version: number }>(
      `INSERT INTO ledger.fee_schedules (line, version, rate_bps, flat_kobo, valid_from, valid_to)
       SELECT $1, coalesce(max(version), 0) + 1, $2, $3, $4,
              (SELECT min(valid_from) FROM ledger.fee_schedules WHERE line = $1 AND valid_from > $4)
       FROM ledger.fee_schedules WHERE line = $1
       RETURNING version`,
      [line, rate, flat, at],
    );
    opened.push({ line, version: inserted.rows[0].version });
  }
  return opened;
}

// A rate fee rounds down to whole kobo, in the payer's favour; a flat fee is its price.
export async function feeFor(
  db: Pool | PoolClient,
  line: string,
  baseKobo: number,
  at: Date,
): Promise<{ feeKobo: number; schedule: FeeSchedule }> {
  if (!Number.isSafeInteger(baseKobo) || baseKobo < 0) throw new Error(`A fee base is whole kobo, not ${baseKobo}`);
  const schedule = await feeSchedule(db, line, at);
  const feeKobo =
    schedule.rateBps !== null
      ? Number((BigInt(baseKobo) * BigInt(schedule.rateBps)) / 10_000n)
      : (schedule.flatKobo as number);
  return { feeKobo, schedule };
}
