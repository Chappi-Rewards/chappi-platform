import { MERCHANT_POINTS_DEFAULT_BPS } from '../../../config/params.js';
import type { components } from '../schema.js';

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

export function seed(now: Date): Seed {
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
    phoneCodes: new Map(),
    stores: structuredClone(SAMPLE_STORES),
    products: structuredClone(SAMPLE_PRODUCTS),
    offers,
  };
}
