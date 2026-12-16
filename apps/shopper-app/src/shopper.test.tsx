import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pointsFor, POINT_VALUE_TEXT } from './points';
import { streakFor } from './checkin';
import {
  basketFromList,
  emptyBasket,
  itemCount,
  pointsFor as basketPoints,
  quantityOf,
  setQuantity,
  totalKobo,
} from './basket';
import { displayPhone, internationalPhone } from './phone';
import { customerIdFor } from './bills';
import { daysLeft } from './offers';
import { atShop } from './listShop';
import { placeOnMap } from './map';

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

describe('pickup basket', () => {
  const malt = { productId: 'p-malt', name: 'Sunrise Malt', priceKobo: 60_000 };
  const rice = { productId: 'p-rice', name: 'Rice', priceKobo: 150_000 };

  it('adds, changes and removes products, keeping the order they came in', () => {
    let basket = emptyBasket('st-1', 'Alhaji Musa Stores', 100);
    basket = setQuantity(basket, malt, 2);
    basket = setQuantity(basket, rice, 1);
    basket = setQuantity(basket, malt, 4);
    expect(basket.lines.map((l) => [l.productId, l.quantity])).toEqual([
      ['p-malt', 4],
      ['p-rice', 1],
    ]);
    expect(itemCount(basket)).toBe(5);
    expect(totalKobo(basket)).toBe(390_000);
    expect(quantityOf(basket, 'p-rice')).toBe(1);
    basket = setQuantity(basket, rice, 0);
    expect(quantityOf(basket, 'p-rice')).toBe(0);
    expect(itemCount(null)).toBe(0);
  });

  it('estimates the shop points in whole points at its rate', () => {
    expect(basketPoints(390_000, 100)).toBe(39);
    expect(basketPoints(390_000, 50)).toBe(19);
    expect(basketPoints(0, 100)).toBe(0);
  });

  it('fills from the shopping list with what the shop has in stock', () => {
    const { basket, missing } = basketFromList(
      emptyBasket('st-1', 'Alhaji Musa Stores', 100),
      [
        { id: 'p-malt', quantity: 3 },
        { id: 'p-rice', quantity: 1 },
        { id: 'p-soap', quantity: 2 },
      ],
      [
        { ...malt, inStock: true },
        { ...rice, inStock: false },
      ],
    );
    expect(basket.lines).toEqual([{ ...malt, quantity: 3 }]);
    expect(missing).toBe(2);
  });
});

describe('bills and offers', () => {
  it('turn what the shopper types into the number the biller wants', () => {
    expect(customerIdFor('phone', '0806 551 4410')).toBe('+2348065514410');
    expect(customerIdFor('meter', '4512 3456 789')).toBe('45123456789');
    expect(customerIdFor('meter', '1234')).toBeNull();
    expect(customerIdFor('smartcard', '70 1234 5678')).toBe('7012345678');
    expect(customerIdFor('smartcard', '701234567890')).toBeNull();
  });

  it('count an offer down to its last day in Lagos', () => {
    const now = new Date('2026-12-16T10:00:00+01:00');
    expect(daysLeft('2026-12-25', now)).toBe(9);
    expect(daysLeft('2026-12-16', now)).toBe(0);
    expect(daysLeft('2026-12-01', now)).toBe(0);
  });
});

describe('shops map and the list at a shop', () => {
  it('places shops inside the map, north at the top', () => {
    const [north, south] = placeOnMap(
      [
        { lat: 9.1, lng: 7.4 },
        { lat: 9.0, lng: 7.5 },
      ],
      350,
      200,
    );
    expect(north).toEqual({ x: 28, y: 28 });
    expect(south).toEqual({ x: 322, y: 172 });
    expect(placeOnMap([], 350, 200)).toEqual([]);
  });

  it('prices each list item at the chosen shop, or marks it missing', () => {
    const shop = {
      name: 'Alhaji Musa Stores',
      distance: null,
      pointsRateBps: 100,
      offers: [
        { productId: 'p-malt', name: 'Malt', priceKobo: 40_000, inStock: true },
        {
          productId: 'p-rice',
          name: 'Rice',
          priceKobo: 950_000,
          inStock: false,
        },
      ],
    };
    expect(
      atShop(
        [
          { id: 'p-malt', quantity: 5 },
          { id: 'p-rice', quantity: 1 },
        ],
        shop,
      ),
    ).toEqual([
      { id: 'p-malt', priceKobo: 40_000, points: 20 },
      { id: 'p-rice', priceKobo: null, points: 0 },
    ]);
  });
});
