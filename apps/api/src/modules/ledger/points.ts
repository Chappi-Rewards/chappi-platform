import type { Pool, PoolClient } from 'pg';
import { POINT_EXPIRY_MONTHS, POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import type { AccountRef, Purpose } from './accounts.js';

// The database functions count 100 kobo to a point (migration 0014); params.ts must agree.
if (POINT_VALUE_KOBO !== 100) throw new Error('ledger.spend_points and expire_points assume 1 point = 100 kobo');

// Who paid for points: a merchant (its store), a brand, Chappi's launch budget, or Chappi's
// engagement budget (daily check-ins).
export type Funder =
  | { type: 'merchant'; id: string }
  | { type: 'brand'; id: string }
  | { type: 'chappi_launch' }
  | { type: 'chappi_engagement' };

function chappiFunded(funder: Funder): funder is { type: 'chappi_launch' } | { type: 'chappi_engagement' } {
  return funder.type === 'chappi_launch' || funder.type === 'chappi_engagement';
}

export interface SpentLot {
  lotId: string;
  funderType: string;
  funderId: string | null;
  points: number;
}

export function wholePoints(points: number): void {
  if (!Number.isSafeInteger(points) || points <= 0) throw new Error(`Points are whole points above zero, not ${points}`);
}

// The funder's account is debited and the shopper's points account for that funder credited.
export function issueAccounts(shopperId: string, funder: Funder): { from: AccountRef; to: AccountRef } {
  if (!chappiFunded(funder) && !funder.id) throw new Error(`A ${funder.type} funder needs its ID`);
  const purpose: Record<Funder['type'], Purpose> = {
    merchant: 'points_merchant_funded',
    brand: 'points_brand_funded',
    chappi_launch: 'points_launch_funded',
    chappi_engagement: 'points_engagement_funded',
  };
  const from: AccountRef =
    funder.type === 'merchant'
      ? { ownerType: 'merchant', ownerId: funder.id, purpose: 'merchant_payable' }
      : funder.type === 'brand'
        ? { ownerType: 'brand', ownerId: funder.id, purpose: 'brand_wallet' }
        : funder.type === 'chappi_launch'
          ? { ownerType: 'chappi', purpose: 'launch_budget' }
          : { ownerType: 'chappi', purpose: 'engagement_budget' };
  return { from, to: { ownerType: 'shopper', ownerId: shopperId, purpose: purpose[funder.type] } };
}

export async function addLot(
  client: PoolClient,
  lot: { shopperId: string; accountId: string; funder: Funder; transactionId: string; points: number; at: Date },
): Promise<void> {
  await client.query(
    `INSERT INTO ledger.point_lots
       (shopper_user_id, account_id, funder_type, funder_id, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6, $7::timestamptz, $7::timestamptz + make_interval(months => $8))`,
    [
      lot.shopperId,
      lot.accountId,
      lot.funder.type,
      chappiFunded(lot.funder) ? null : lot.funder.id,
      lot.transactionId,
      lot.points,
      lot.at,
      POINT_EXPIRY_MONTHS,
    ],
  );
}

// Takes points through ledger.spend_points only: soonest-expiring first, lots locked, an
// overspend refused by the database.
export async function takePoints(
  client: PoolClient,
  shopperId: string,
  points: number,
  transactionId: string,
): Promise<(SpentLot & { accountId: string })[]> {
  const taken = await client.query<{ lot_id: string; account_id: string; funder_type: string; funder_id: string | null; points: string }>(
    'SELECT lot_id, account_id, funder_type, funder_id, points FROM ledger.spend_points($1, $2, $3)',
    [shopperId, points, transactionId],
  );
  return taken.rows.map((row) => ({
    lotId: row.lot_id,
    accountId: row.account_id,
    funderType: row.funder_type,
    funderId: row.funder_id,
    points: Number(row.points),
  }));
}

export async function pointsOf(db: Pool | PoolClient, shopperId: string, at: Date): Promise<number> {
  const found = await db.query<{ points: string }>(
    `SELECT coalesce(sum(points_remaining), 0) AS points FROM ledger.point_lots
     WHERE shopper_user_id = $1 AND points_remaining > 0 AND expires_at > $2`,
    [shopperId, at],
  );
  return Number(found.rows[0].points);
}

export async function pointsOutstanding(db: Pool | PoolClient): Promise<number> {
  const found = await db.query<{ kobo: string }>(
    'SELECT coalesce(sum(outstanding_kobo), 0) AS kobo FROM ledger.points_outstanding',
  );
  return Number(found.rows[0].kobo);
}

// Takes what is left of one lot, as part of a reversal or claw-back transaction that debits the
// lot's points account by the same amount.
export async function consumeLot(client: PoolClient, lotId: string, transactionId: string, points: number): Promise<void> {
  wholePoints(points);
  await client.query('INSERT INTO ledger.point_lot_consumptions (lot_id, transaction_id, points) VALUES ($1, $2, $3)', [
    lotId,
    transactionId,
    points,
  ]);
}
