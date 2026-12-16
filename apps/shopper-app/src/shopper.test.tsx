import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isOn, type Flag } from './flags';
import { pointsFor, POINT_VALUE_TEXT } from './points';

const none: Record<Flag, string | undefined> = {
  missions: undefined,
  placeholderPages: undefined,
};
const all: Record<Flag, string | undefined> = {
  missions: 'on',
  placeholderPages: 'on',
};

describe('flags', () => {
  it('are off unless set', () => {
    for (const flag of Object.keys(none) as Flag[])
      expect(isOn(flag, none, true)).toBe(false);
  });

  it('turn on only in a development build', () => {
    for (const flag of Object.keys(all) as Flag[]) {
      expect(isOn(flag, all, true)).toBe(true);
      expect(isOn(flag, all, false)).toBe(false);
    }
  });

  it('take only the exact value on', () => {
    expect(isOn('missions', { ...none, missions: 'true' }, true)).toBe(false);
  });
});

describe('points', () => {
  it('values one point at one naira', () => {
    expect(POINT_VALUE_TEXT).toBe('1 point = ₦1.');
    expect(pointsFor(500)).toBe(500);
    expect(pointsFor(99.9)).toBe(99);
  });

  it('charges nothing for an empty or bad amount', () => {
    expect(pointsFor(0)).toBe(0);
    expect(pointsFor(-5)).toBe(0);
    expect(pointsFor(Number.NaN)).toBe(0);
  });
});

describe('screens', () => {
  const app = readFileSync('apps/shopper-app/App.tsx', 'utf8');

  it('show none of the retired rates', () => {
    expect(app).not.toMatch(/10 points/);
    expect(app).not.toMatch(/₦10 /);
    expect(app).not.toMatch(/Check in daily/);
  });

  it('keep missions and placeholder pages behind flags, and call no retired route', () => {
    for (const retired of [
      '/checkins',
      '/purchases/claim',
      '/shopping-list',
      '/notifications',
      '/auth/request-code',
    ]) {
      expect(app).not.toContain(retired);
    }
    for (const screen of [
      'missions',
      'security',
      'support',
      'privacy',
      'terms',
    ]) {
      expect(app).toMatch(new RegExp(`if\\(screen==='${screen}' && isOn\\('`));
    }
  });
});
