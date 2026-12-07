import {
  COLLECTIONS_FEE_BPS,
  MERCHANT_MONTHLY_FEE_CAP_BPS,
  MERCHANT_POINTS_DEFAULT_BPS,
  ONLINE_ORDER_COMMISSION_BPS,
  POINT_VALUE_KOBO,
  REWARDS_FEE_BPS,
} from '../../../config/params.js';
import type { components } from '../schema.js';
import { sampleBrand, type BrandState } from './campaigns.js';
import { sampleCredit, type CreditState } from './credit.js';
import { SAMPLE_REPS, type RepState } from './distributor.js';
import {
  OPS_USERS,
  sampleCases,
  samplePayoutRuns,
  type OpsRole,
} from './ops.js';
import { sampleTickets, type Ticket } from './support.js';
import { sampleField, type FieldState } from './field.js';
import {
  SAMPLE_PROFILES,
  sampleSubmissions,
  type StoreProfile,
  type Submission,
} from './people.js';
import type { RewardRecord } from './rewards.js';

type S = components['schemas'];

// Sample data for running every interface before its service exists. Names, phone numbers
// and barcodes are invented; barcodes use the GS1 restricted range (20...), so they can never
// match a real product.
const DAY_MS = 86_400_000;

// Sample shopper credentials for the mock only: PIN 1357, and every phone code is 246810.
export const SAMPLE_SHOPPER_PIN = '1357';
export const SAMPLE_PHONE_CODE = '246810';

export interface Seed {
  me: S['Me'];
  shopper: S['Me'] & {
    points: number;
    pin: string;
    failedPins: number;
    lockedUntil: number;
  };
  sales: S['Sale'][];
  orders: S['Order'][];
  distributor: S['Me'] & { supplierId: string };
  suppliers: (S['Supplier'] & { storeIds: string[] })[];
  supplierOffers: S['SupplierOffer'][];
  restockOrders: S['RestockOrder'][];
  payoutAccount: S['PayoutAccount'] | null;
  payoutHistory: (S['Payout'] & { salesKobo: number })[];
  lastMonth: S['MonthlyStatement'];
  heldBonuses: { amountKobo: number; releaseOn: string; campaignId?: string }[];
  billPurchases: { owner: string; purchase: S['BillPurchase'] }[];
  credit: CreditState;
  brandUser: S['Me'];
  brand: BrandState;
  campaigns: S['Campaign'][];
  campaignJoins: string[];
  holdouts: Map<string, string[]>;
  rewards: RewardRecord[];
  reps: RepState[];
  deliveredOn: Map<string, string>;
  opsUsers: Record<OpsRole, S['Me']>;
  cases: S['FraudCase'][];
  payoutRuns: S['PayoutRun'][];
  audit: S['AuditEntry'][];
  storeProfiles: Record<string, StoreProfile>;
  dataRequests: S['DataRequest'][];
  submissions: Submission[];
  tickets: Ticket[];
  field: FieldState;
  shopperOpenedAt: string;
  shopperOpeningPoints: number;
  phoneCodes: Map<string, string>;
  stores: S['Store'][];
  products: S['Product'][];
  offers: S['Offer'][];
}

export const SAMPLE_PRODUCTS: S['Product'][] = [
  [
    'p-malt',
    '2000000000015',
    'Sunrise Beverages',
    'Sunrise Malt',
    '330 ml',
    'Drinks',
  ],
  [
    'p-milk',
    '2000000000022',
    'Dairyland',
    'Dairyland Evaporated Milk',
    '160 g',
    'Dairy',
  ],
  [
    'p-rice',
    '2000000000039',
    'Arewa Gold',
    'Arewa Gold Parboiled Rice',
    '5 kg',
    'Grains',
  ],
  [
    'p-noodles',
    '2000000000046',
    'Sahel Foods',
    'Sahel Chicken Noodles',
    '70 g',
    'Noodles and pasta',
  ],
  [
    'p-water',
    '2000000000053',
    'Zuma Springs',
    'Zuma Table Water',
    '75 cl',
    'Drinks',
  ],
  [
    'p-biscuit',
    '2000000000060',
    'Kano Crunch',
    'Kano Crunch Cabin Biscuits',
    '100 g',
    'Snacks',
  ],
  [
    'p-soap',
    '2000000000077',
    'Bright',
    'Bright Washing Powder',
    '500 g',
    'Household',
  ],
].map(([id, gtin, brand, name, size, category]) => ({
  id,
  gtin,
  brand,
  name,
  size,
  category,
  photoUrl: null,
  status: 'live' as const,
}));

SAMPLE_PRODUCTS.push({
  id: 'p-tomato',
  gtin: null,
  brand: 'Loose produce',
  name: 'Fresh tomatoes',
  size: 'Small basket',
  category: 'Fresh produce',
  photoUrl: null,
  status: 'in_review',
});

export const SAMPLE_STORES: S['Store'][] = [
  {
    id: 'st-alhaji-musa',
    name: 'Alhaji Musa Stores',
    type: 'independent',
    city: 'abuja',
    area: 'Nyanya',
    landmark: 'Opposite the Nyanya motor park, beside the pharmacy',
    location: { lat: 9.0136, lng: 7.5649 },
    pointsRateBps: MERCHANT_POINTS_DEFAULT_BPS,
    plan: 'basic',
  },
  {
    id: 'st-barka',
    name: 'Barka Provisions',
    type: 'independent',
    city: 'kaduna',
    area: 'Kawo',
    landmark: 'Kawo market, gate 2',
    location: { lat: 10.5875, lng: 7.4461 },
    pointsRateBps: MERCHANT_POINTS_DEFAULT_BPS,
    plan: 'basic',
  },
  {
    id: 'st-dala',
    name: 'Dala Mini Mart',
    type: 'independent',
    city: 'kano',
    area: 'Sabon Gari',
    landmark: 'Off Ibrahim Taiwo Road, near the mosque',
    location: { lat: 12.0011, lng: 8.5277 },
    pointsRateBps: MERCHANT_POINTS_DEFAULT_BPS,
    plan: 'pro',
  },
];

// Each store is served by one distributor per category; Northern Star serves Alhaji Musa
// Stores for drinks and dairy, Arewa Foods for grains and noodles.
export const SAMPLE_SUPPLIERS: (S['Supplier'] & { storeIds: string[] })[] = [
  {
    id: 'sup-northern-star',
    name: 'Northern Star Distribution',
    categories: ['Drinks', 'Dairy'],
    areas: ['Nyanya', 'Karu', 'Mararaba'],
    storeIds: ['st-alhaji-musa'],
  },
  {
    id: 'sup-arewa-foods',
    name: 'Arewa Foods Distribution',
    categories: ['Grains', 'Noodles and pasta'],
    areas: ['Nyanya', 'Kugbo'],
    storeIds: ['st-alhaji-musa'],
  },
];

// Supplier, product, price in kobo and minimum order quantity.
const SAMPLE_SUPPLIER_SHELF: [string, string, number, number][] = [
  ['sup-northern-star', 'p-malt', 34000, 24],
  ['sup-northern-star', 'p-milk', 29500, 12],
  ['sup-northern-star', 'p-water', 11000, 20],
  ['sup-arewa-foods', 'p-rice', 860000, 2],
  ['sup-arewa-foods', 'p-noodles', 21000, 40],
];

// Price in kobo, stock, and days since the merchant last confirmed it.
const ALHAJI_MUSA_SHELF: [string, number, number, number][] = [
  ['p-malt', 40000, 48, 0],
  ['p-milk', 35000, 6, 1],
  ['p-rice', 950000, 12, 2],
  ['p-noodles', 25000, 120, 0],
  ['p-water', 15000, 60, 3],
  ['p-biscuit', 20000, 0, 1],
  ['p-soap', 60000, 9, 9],
];

export const lagosDate = (d: Date) =>
  new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

// Payouts go out every day, weekends and public holidays included.
export function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + DAY_MS)
    .toISOString()
    .slice(0, 10);
}

// Paid payouts for the five days before today: order payments, redemptions and
// transfers in; fees, merchant-funded points and nothing else out. Amounts in kobo.
const fee = (kobo: number, bps: number) => Math.floor((kobo * bps) / 10_000);

const PAST_DAYS: [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
][] = [
  // sales, orderPayments, orders, redemptions, redeemed, collections, transfers, pointsGiven
  [18_450_000, 1_250_000, 4, 86_000, 3, 2_100_000, 11, 1_845],
  [15_200_000, 640_000, 2, 42_000, 2, 1_480_000, 8, 1_520],
  [21_900_000, 1_780_000, 6, 120_500, 4, 2_650_000, 14, 2_190],
  [12_300_000, 0, 0, 25_000, 1, 980_000, 5, 1_230],
  [19_750_000, 990_000, 3, 64_000, 2, 1_870_000, 10, 1_975],
];

function pastPayouts(now: Date): (S['Payout'] & { salesKobo: number })[] {
  const days = PAST_DAYS.map((_, i) =>
    lagosDate(new Date(now.getTime() - (i + 1) * DAY_MS)),
  );
  return days.map((forDate, i) => {
    const [
      sales,
      orderPay,
      orders,
      redeemed,
      redemptions,
      collections,
      transfers,
      points,
    ] = PAST_DAYS[i];
    const all: S['MoneyLine'][] = [
      { kind: 'order_payments', amountKobo: orderPay, count: orders },
      { kind: 'redemptions', amountKobo: redeemed, count: redemptions },
      { kind: 'collections', amountKobo: collections, count: transfers },
      {
        kind: 'rewards_fee',
        amountKobo: -fee(sales, REWARDS_FEE_BPS),
        count: transfers + orders + 20,
      },
      {
        kind: 'order_commission',
        amountKobo: -fee(orderPay, ONLINE_ORDER_COMMISSION_BPS),
        count: orders,
      },
      {
        kind: 'collections_fee',
        amountKobo: -fee(collections, COLLECTIONS_FEE_BPS),
        count: transfers,
      },
      {
        kind: 'points_funded',
        amountKobo: -points * POINT_VALUE_KOBO,
        count: points,
      },
    ];
    const lines = all.filter((line) => line.amountKobo !== 0);
    const payOn = nextDay(forDate);
    return {
      id: `payout-${forDate}`,
      storeId: 'st-alhaji-musa',
      forDate,
      payOn,
      lines,
      netKobo: lines.reduce((sum, line) => sum + line.amountKobo, 0),
      status:
        payOn <= lagosDate(now) ? ('paid' as const) : ('scheduled' as const),
      bankReference:
        payOn <= lagosDate(now)
          ? `STB${forDate.replaceAll('-', '')}0417`
          : null,
      paidAt: payOn <= lagosDate(now) ? `${payOn}T09:00:00.000Z` : null,
      salesKobo: sales,
    };
  });
}

// Last month in full. Its fees stayed under the cap, so no rebate was due.
function lastMonthStatement(now: Date): S['MonthlyStatement'] {
  const first = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const month = first.toISOString().slice(0, 7);
  const salesKobo = 342_000_000;
  const [orderPay, redeemed, collections, points] = [
    21_400_000, 1_540_000, 39_800_000, 34_200,
  ];
  const fees = [
    fee(salesKobo, REWARDS_FEE_BPS),
    fee(orderPay, ONLINE_ORDER_COMMISSION_BPS),
    fee(collections, COLLECTIONS_FEE_BPS),
  ];
  const lines: S['MoneyLine'][] = [
    { kind: 'order_payments', amountKobo: orderPay, count: 71 },
    { kind: 'redemptions', amountKobo: redeemed, count: 52 },
    { kind: 'collections', amountKobo: collections, count: 236 },
    { kind: 'rewards_fee', amountKobo: -fees[0], count: 902 },
    { kind: 'order_commission', amountKobo: -fees[1], count: 71 },
    { kind: 'collections_fee', amountKobo: -fees[2], count: 236 },
    {
      kind: 'points_funded',
      amountKobo: -points * POINT_VALUE_KOBO,
      count: points,
    },
    { kind: 'credit_repayment', amountKobo: -2_500_000, count: 4 },
  ];
  const feesBeforeCapKobo = fees.reduce((a, b) => a + b, 0);
  const feeCapKobo = fee(salesKobo, MERCHANT_MONTHLY_FEE_CAP_BPS);
  return {
    id: `statement-${month}`,
    storeId: 'st-alhaji-musa',
    month,
    lines,
    salesKobo,
    feesBeforeCapKobo,
    feeCapKobo,
    feesChargedKobo: Math.min(feesBeforeCapKobo, feeCapKobo),
    netPaidKobo: lines.reduce((sum, line) => sum + line.amountKobo, 0),
  };
}

export function seed(now: Date, partnerStore = false): Seed {
  const product = new Map(SAMPLE_PRODUCTS.map((p) => [p.id, p]));
  const offers = ALHAJI_MUSA_SHELF.map(
    ([productId, priceKobo, stock, days]) => ({
      storeId: 'st-alhaji-musa',
      product: product.get(productId)!,
      priceKobo,
      stock,
      lastConfirmedAt: new Date(now.getTime() - days * DAY_MS).toISOString(),
      hidden: false,
    }),
  );
  return {
    me: {
      id: 'u-alhaji-musa',
      phone: '+2348030000001',
      name: 'Musa Abdullahi',
      roles: ['merchant_owner'],
      language: null,
      storeIds: ['st-alhaji-musa'],
    },
    shopper: {
      id: 'u-aisha',
      phone: '+2348030000002',
      name: 'Aisha Bello',
      roles: ['shopper'],
      language: null,
      storeIds: [],
      points: 2450,
      pin: SAMPLE_SHOPPER_PIN,
      failedPins: 0,
      lockedUntil: 0,
    },
    sales: [],
    orders: [],
    distributor: {
      id: 'u-northern-star',
      phone: '+2348030000003',
      name: 'Ibrahim Sani',
      roles: ['distributor'],
      language: null,
      storeIds: [],
      supplierId: 'sup-northern-star',
    },
    suppliers: structuredClone(SAMPLE_SUPPLIERS),
    supplierOffers: SAMPLE_SUPPLIER_SHELF.map(
      ([supplierId, productId, priceKobo, minimumQuantity]) => ({
        supplierId,
        product: product.get(productId)!,
        priceKobo,
        minimumQuantity,
      }),
    ),
    restockOrders: [],
    payoutAccount: {
      bankName: 'Sterling Bank',
      accountNumberLast4: '4417',
      accountName: 'MUSA ABDULLAHI',
    },
    payoutHistory: pastPayouts(now),
    lastMonth: lastMonthStatement(now),
    billPurchases: [],
    credit: sampleCredit(partnerStore),
    brandUser: {
      id: 'u-ngozi',
      phone: '+2348030000004',
      name: 'Ngozi Eze',
      roles: ['brand'],
      language: null,
      storeIds: [],
    },
    brand: sampleBrand(),
    campaigns: [],
    campaignJoins: [],
    holdouts: new Map(),
    rewards: [],
    reps: structuredClone(SAMPLE_REPS),
    deliveredOn: new Map(),
    opsUsers: structuredClone(OPS_USERS),
    cases: sampleCases(now),
    payoutRuns: samplePayoutRuns(now),
    audit: [],
    storeProfiles: structuredClone(SAMPLE_PROFILES),
    dataRequests: [],
    submissions: sampleSubmissions(now),
    tickets: sampleTickets(now),
    field: sampleField(now),
    shopperOpenedAt: new Date(now.getTime() - 30 * DAY_MS).toISOString(),
    shopperOpeningPoints: 2450,
    heldBonuses: [
      {
        amountKobo: 450000,
        releaseOn: lagosDate(new Date(now.getTime() + 3 * DAY_MS)),
      },
    ],
    phoneCodes: new Map(),
    stores: structuredClone(SAMPLE_STORES),
    products: structuredClone(SAMPLE_PRODUCTS),
    offers,
  };
}
