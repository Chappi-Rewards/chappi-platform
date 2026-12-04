import { describe, expect, it } from 'vitest';
import { retryDelayMilliseconds, retryDelaySeconds } from '../apps/api/src/retry-policy.js';

describe('outbox retry policy', () => {
  it('uses the specified delay sequence before jitter', () => {
    expect(Array.from({ length: 9 }, (_, i) => retryDelaySeconds(i + 1))).toEqual([
      5, 10, 20, 40, 80, 160, 320, 600, 600,
    ]);
  });

  it('caps jittered delays at 600 seconds and rejects attempts outside the retry range', () => {
    for (let attempt = 1; attempt < 10; attempt++) {
      const base = retryDelaySeconds(attempt) * 1000;
      const delay = retryDelayMilliseconds(attempt);
      expect(delay).toBeGreaterThanOrEqual(base * 0.8);
      expect(delay).toBeLessThanOrEqual(Math.min(base * 1.2, 600000));
    }
    expect(() => retryDelaySeconds(0)).toThrow(RangeError);
    expect(() => retryDelaySeconds(10)).toThrow(RangeError);
  });
});
