import { randomInt } from 'node:crypto';
import {
  RELAY_FIRST_RETRY_SECONDS,
  RELAY_MAX_ATTEMPTS,
  RELAY_MAX_RETRY_DELAY_SECONDS,
  RELAY_RETRY_JITTER_BPS,
  RELAY_RETRY_MULTIPLIER,
} from '../../../packages/config/params.js';

export function retryDelaySeconds(failedAttempts: number): number {
  if (!Number.isInteger(failedAttempts) || failedAttempts < 1 || failedAttempts >= RELAY_MAX_ATTEMPTS) {
    throw new RangeError('Retry delay requires a failed attempt before the retry limit');
  }
  return Math.min(
    RELAY_FIRST_RETRY_SECONDS * RELAY_RETRY_MULTIPLIER ** (failedAttempts - 1),
    RELAY_MAX_RETRY_DELAY_SECONDS,
  );
}

export function retryDelayMilliseconds(failedAttempts: number): number {
  const baseMilliseconds = retryDelaySeconds(failedAttempts) * 1000;
  const offsetBps = randomInt(-RELAY_RETRY_JITTER_BPS, RELAY_RETRY_JITTER_BPS + 1);
  return Math.min(
    Math.floor((baseMilliseconds * (10000 + offsetBps)) / 10000),
    RELAY_MAX_RETRY_DELAY_SECONDS * 1000,
  );
}
