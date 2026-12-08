// Point value from the shared parameters: 1 point = ₦1 (docs/spec/from-current-app.md, retired
// rates). The old "10 points = ₦1" rate is gone from every screen.
import { POINT_VALUE_KOBO } from '../../../packages/config/params.js';

const KOBO_PER_NAIRA = 100;

// Points needed to pay a whole-naira amount; anything that is not a positive number costs nothing.
export function pointsFor(naira: number): number {
  if (!Number.isFinite(naira) || naira <= 0) return 0;
  return Math.ceil((Math.floor(naira) * KOBO_PER_NAIRA) / POINT_VALUE_KOBO);
}

export const POINT_VALUE_TEXT = `1 point = ₦${POINT_VALUE_KOBO / KOBO_PER_NAIRA}.`;
