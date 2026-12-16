import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pointsFor, POINT_VALUE_TEXT } from './points';
import { streakFor } from './checkin';
import { displayPhone, internationalPhone } from './phone';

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
  const dir = 'apps/shopper-app/src';
  const files = [
    'App.tsx',
    'api.ts',
    ...readdirSync(`${dir}/screens`).map((f) => `screens/${f}`),
  ];
  const code = files.map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('\n');
  const en = JSON.parse(
    readFileSync('packages/i18n/packs/en.json', 'utf8'),
  ) as { strings: Record<string, unknown> };
  const words = JSON.stringify(
    Object.entries(en.strings).filter(([k]) => k.startsWith('shopper.')),
  );

  it('show none of the retired rates or the shop-scans-shopper QR', () => {
    expect(words).not.toMatch(/10 points = /);
    expect(words).not.toMatch(/1\.5 points/);
    expect(words).not.toMatch(/My QR/);
    expect(words).not.toMatch(/Show this at the till/);
  });

  it('call no route of the old backend', () => {
    for (const retired of [
      '/checkins',
      '/purchases/claim',
      '/auth/request-code',
    ]) {
      expect(code).not.toContain(retired);
    }
  });

  it('use only keys the English pack defines', () => {
    const used = new Set(code.match(/'shopper\.[A-Za-z.]+'/g) ?? []);
    for (const key of used)
      expect(en.strings, key).toHaveProperty([key.slice(1, -1)]);
  });
});

describe('daily check-in', () => {
  const state = (streak: number, done: boolean, today: number) => ({
    checkedInToday: done,
    streak,
    todayPoints: today,
    lagosDay: '2026-12-16',
  });

  it('builds to 10 days at 1 point, then 2 a day', () => {
    expect(streakFor(state(4, false, 1))).toMatchObject({
      barDays: 4,
      daysToBoost: 6,
      boosted: false,
      earned: 4,
    });
    expect(streakFor(state(10, false, 2))).toMatchObject({
      barDays: 10,
      boosted: true,
      todayPoints: 2,
    });
    expect(streakFor(state(12, true, 2))).toMatchObject({
      barDays: 10,
      boosted: true,
      earned: 14,
    });
  });

  it('starts from nothing before the first check-in', () => {
    expect(streakFor(null)).toMatchObject({
      days: 0,
      barDays: 0,
      todayPoints: 1,
      daysToBoost: 10,
    });
  });
});

describe('phone numbers', () => {
  it('take the ways shoppers type them', () => {
    for (const typed of [
      '0806 551 4410',
      '08065514410',
      '8065514410',
      '+234 806 551 4410',
      '2348065514410',
    ])
      expect(internationalPhone(typed)).toBe('+2348065514410');
    expect(displayPhone('+2348065514410')).toBe('0806 551 4410');
  });

  it('refuse what is not a Nigerian mobile number', () => {
    for (const typed of ['', '0806 551', '01 234 5678', '0606 551 4410'])
      expect(internationalPhone(typed)).toBeNull();
  });
});
