import type { Pool, PoolClient } from 'pg';
import {
  CHECK_IN_DAILY_POINTS,
  CHECK_IN_STREAK_DAILY_POINTS,
  CHECK_IN_STREAK_DAYS,
} from '../../../../../packages/config/params.js';
import type { LedgerService } from './ledger.service.js';

type Db = Pool | PoolClient;

export interface CheckInState {
  checkedInToday: boolean;
  // Check-ins in a row up to today; a streak that missed yesterday shows 0.
  streak: number;
  // Points for checking in today, or what today's check-in earned.
  todayPoints: number;
  lagosDay: string;
}

const DAY_MS = 86_400_000;
const LAGOS_OFFSET_MS = 3_600_000;

export function lagosDay(at: Date): string {
  return new Date(at.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}

function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

// 1 point a day; from the 11th check-in in a row, 2 points a day for as long as the streak
// lasts; a missed day starts again at 1 (params.ts, DECISIONS.md).
export function pointsFor(streak: number): number {
  return streak > CHECK_IN_STREAK_DAYS ? CHECK_IN_STREAK_DAILY_POINTS : CHECK_IN_DAILY_POINTS;
}

// The daily check-in, funded by the Chappi engagement budget so no point is unfunded. One per
// shopper per Lagos day.
export class CheckIns {
  constructor(private readonly ledger: LedgerService) {}

  async state(db: Db, shopperId: string, at: Date = new Date()): Promise<CheckInState> {
    const today = lagosDay(at);
    const found = await db.query<{ lagos_day: string; streak: number; points: number }>(
      `SELECT to_char(lagos_day, 'YYYY-MM-DD') AS lagos_day, streak, points FROM ledger.check_ins
       WHERE shopper_id = $1 AND lagos_day IN ($2::date, $3::date)`,
      [shopperId, today, dayBefore(today)],
    );
    const byDay = new Map(found.rows.map((r) => [r.lagos_day, r]));
    const done = byDay.get(today);
    if (done) return { checkedInToday: true, streak: done.streak, todayPoints: done.points, lagosDay: today };
    const streak = byDay.get(dayBefore(today))?.streak ?? 0;
    return { checkedInToday: false, streak, todayPoints: pointsFor(streak + 1), lagosDay: today };
  }

  // Checks the shopper in for today. A second check-in the same day changes nothing and says so.
  async checkIn(client: PoolClient, shopperId: string, at: Date = new Date()): Promise<{ awarded: number; state: CheckInState }> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('ledger:check-in:' || $1, 0))`, [shopperId]);
    const before = await this.state(client, shopperId, at);
    if (before.checkedInToday) return { awarded: 0, state: before };
    const streak = before.streak + 1;
    const points = before.todayPoints;
    const posted = await this.ledger.issuePoints(client, {
      shopperId,
      points,
      funder: { type: 'chappi_engagement' },
      idempotencyKey: `check_in:${shopperId}:${before.lagosDay}`,
      at,
    });
    await client.query(
      `INSERT INTO ledger.check_ins (shopper_id, lagos_day, streak, points, transaction_id, checked_in_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [shopperId, before.lagosDay, streak, points, posted.transactionId, at],
    );
    return { awarded: points, state: { checkedInToday: true, streak, todayPoints: points, lagosDay: before.lagosDay } };
  }
}
