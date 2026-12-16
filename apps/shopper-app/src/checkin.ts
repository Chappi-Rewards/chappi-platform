import {
  CHECK_IN_DAILY_POINTS,
  CHECK_IN_STREAK_DAILY_POINTS,
  CHECK_IN_STREAK_DAYS,
} from '../../../packages/config/params.js';
import type { CheckInState } from './api.js';

export interface Streak {
  // Check-ins in a row, today's included once done.
  days: number;
  // Filled segments of the 10-day bar.
  barDays: number;
  target: number;
  // Every day now earns the streak rate.
  boosted: boolean;
  // Today's check-in: what it earns, or earned.
  todayPoints: number;
  daysToBoost: number;
  boostPoints: number;
  // Points this streak has earned so far.
  earned: number;
}

// The owner's rule (DECISIONS.md, daily check-in): 1 point a day, 2 a day from the 11th day
// in a row; a missed day starts again at 1.
export function streakFor(state: CheckInState | null): Streak {
  const days = state?.streak ?? 0;
  const target = CHECK_IN_STREAK_DAYS;
  const barDays = Math.min(days, target);
  const todayPoints = state?.todayPoints ?? CHECK_IN_DAILY_POINTS;
  return {
    days,
    barDays,
    target,
    boosted: todayPoints === CHECK_IN_STREAK_DAILY_POINTS,
    todayPoints,
    daysToBoost: target - barDays,
    boostPoints: CHECK_IN_STREAK_DAILY_POINTS,
    earned:
      barDays * CHECK_IN_DAILY_POINTS +
      Math.max(0, days - target) * CHECK_IN_STREAK_DAILY_POINTS,
  };
}
