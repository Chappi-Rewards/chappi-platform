import type { PoolClient } from 'pg';
import { loadCatalogueSeed, type CatalogueSeed } from './modules/catalogue/index.js';

// Staging only: a small catalogue of invented brands, two shops in each city owned by one
// tester, and one tester brand with approved claims and a funded campaign wallet, so every app
// has something to show before field agents onboard real shops. Refused in production; safe to
// load again (nothing is added twice).

type City = 'abuja' | 'kaduna' | 'kano';

const PRODUCTS: [brand: string, name: string, size: string, category: string, priceKobo: number][] = [
  ['Arewa Dairy', 'Arewa Dairy Full Cream Milk Powder', '400 g', 'Dairy', 280_000],
  ['Arewa Dairy', 'Arewa Dairy Evaporated Milk', '160 g', 'Dairy', 65_000],
  ['Arewa Dairy', 'Arewa Dairy Yoghurt Strawberry', '500 ml', 'Dairy', 120_000],
  ['Sunrise Foods', 'Sunrise Instant Noodles Chicken', '70 g', 'Noodles and pasta', 25_000],
  ['Sunrise Foods', 'Sunrise Spaghetti', '500 g', 'Noodles and pasta', 110_000],
  ['Sunrise Foods', 'Sunrise Seasoning Cubes', '100 g', 'Seasoning', 30_000],
  ['Golden Grain', 'Golden Grain Semolina', '1 kg', 'Flour and grains', 160_000],
  ['Golden Grain', 'Golden Grain Parboiled Rice', '5 kg', 'Flour and grains', 950_000],
  ['Golden Grain', 'Golden Grain Granulated Sugar', '500 g', 'Sugar and sweeteners', 90_000],
  ['Kano Gold', 'Kano Gold Vegetable Oil', '1 l', 'Cooking oil', 280_000],
  ['Kano Gold', 'Kano Gold Groundnut Oil', '750 ml', 'Cooking oil', 310_000],
  ['Zuma Drinks', 'Zuma Malt Drink', '330 ml', 'Drinks', 50_000],
  ['Zuma Drinks', 'Zuma Table Water', '75 cl', 'Drinks', 20_000],
  ['Zuma Drinks', 'Zuma Chocolate Drink', '400 g', 'Drinks', 260_000],
  ['Clearwave', 'Clearwave Bathing Soap', '150 g', 'Personal care', 45_000],
  ['Clearwave', 'Clearwave Detergent', '900 g', 'Household', 150_000],
];

const SHOPS: { name: string; city: City; area: string; landmark: string; lat: number; lng: number; shopType: 'provisions' | 'bukka' | 'pharmacy' }[] = [
  { name: 'Mama Ngozi Provisions', city: 'abuja', area: 'Wuse 2', landmark: 'Near Banex Plaza', lat: 9.0799, lng: 7.4794, shopType: 'provisions' },
  { name: 'Garki Corner Store', city: 'abuja', area: 'Garki', landmark: 'Area 11 junction', lat: 9.0335, lng: 7.4917, shopType: 'provisions' },
  { name: 'Barnawa Family Mart', city: 'kaduna', area: 'Barnawa', landmark: 'Opposite the market gate', lat: 10.4806, lng: 7.4337, shopType: 'provisions' },
  { name: 'Ungwan Rimi Stores', city: 'kaduna', area: 'Ungwan Rimi', landmark: 'By the roundabout', lat: 10.5486, lng: 7.4512, shopType: 'provisions' },
  { name: 'Sabon Gari Provisions', city: 'kano', area: 'Sabon Gari', landmark: 'Off Enugu Road', lat: 12.0144, lng: 8.5322, shopType: 'provisions' },
  { name: 'Nassarawa Quick Shop', city: 'kano', area: 'Nassarawa GRA', landmark: 'Near the filling station', lat: 11.9897, lng: 8.5503, shopType: 'provisions' },
];

export const DEMO_SEED: CatalogueSeed = {
  categories: [...new Set(PRODUCTS.map((p) => p[3]))].map((name) => ({ name })),
  products: PRODUCTS.map(([brand, name, size, category]) => ({ gtin: null, brand, name, size, category })),
  starterLists: { provisions: PRODUCTS.map((p) => p[1]) },
};

export const DEMO_BRAND = 'Arewa Dairy';
export const DEMO_WALLET_KOBO = 500_000_000;

export interface StagingDemoDependencies {
  userForPhone: (client: PoolClient, phone: string) => Promise<string>;
  createStore: (
    client: PoolClient,
    input: { ownerUserId: string; name: string; storeType: 'independent'; shopType: 'provisions' | 'bukka' | 'pharmacy'; city: City; area: string; landmark: string; lat: number; lng: number },
  ) => Promise<{ id: string }>;
  fundWallet: (client: PoolClient, brandId: string, amountKobo: number, reference: string) => Promise<unknown>;
}

export function stagingDemo(env: Record<string, string | undefined>): { ownerPhone: string; brandPhone: string } | undefined {
  const ownerPhone = env.STAGING_DEMO_OWNER_PHONE;
  const brandPhone = env.STAGING_DEMO_BRAND_PHONE;
  if (!ownerPhone && !brandPhone) return undefined;
  if (env.NODE_ENV === 'production') throw new Error('The staging demo is not available in production');
  if (!ownerPhone || !brandPhone || !/^\+234\d{10}$/.test(ownerPhone) || !/^\+234\d{10}$/.test(brandPhone)) {
    throw new Error('STAGING_DEMO_OWNER_PHONE and STAGING_DEMO_BRAND_PHONE must both be +234 and 10 digits');
  }
  return { ownerPhone, brandPhone };
}

export async function loadStagingDemo(
  client: PoolClient,
  deps: StagingDemoDependencies,
  phones: { ownerPhone: string; brandPhone: string },
): Promise<{ shops: number }> {
  await loadCatalogueSeed(client, DEMO_SEED);
  const products = (
    await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM catalogue.products WHERE gtin IS NULL AND status = 'active' AND name = ANY ($1::text[])`,
      [PRODUCTS.map((p) => p[1])],
    )
  ).rows;
  const priceOf = new Map(PRODUCTS.map((p) => [p[1], p[4]]));

  const ownerId = await deps.userForPhone(client, phones.ownerPhone);
  let shops = 0;
  for (const shop of SHOPS) {
    const existing = await client.query<{ id: string }>('SELECT id FROM offers.stores WHERE name = $1 AND city = $2', [shop.name, shop.city]);
    let storeId = existing.rows[0]?.id;
    if (!storeId) {
      storeId = (await deps.createStore(client, { ownerUserId: ownerId, storeType: 'independent', ...shop })).id;
      shops += 1;
    }
    await client.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner')
       ON CONFLICT DO NOTHING`,
      [ownerId, storeId],
    );
    for (const [i, product] of products.entries()) {
      await client.query(
        `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, $3, $4)
         ON CONFLICT (store_id, product_id) DO NOTHING`,
        [storeId, product.id, priceOf.get(product.name), 12 + ((i * 7) % 30)],
      );
    }
  }

  const brandUser = await deps.userForPhone(client, phones.brandPhone);
  const brandId = (await client.query<{ id: string }>('SELECT id FROM catalogue.brands WHERE name = $1', [DEMO_BRAND])).rows[0].id;
  await client.query(
    `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'brand', $2, 'brand_admin') ON CONFLICT DO NOTHING`,
    [brandUser, brandId],
  );
  await client.query(
    `INSERT INTO catalogue.brand_claims (brand_id, product_id, status, valid_from, valid_until, fee_transaction_id)
     SELECT $1, p.id, 'approved', current_date - 1, current_date + 365, platform.uuid_v7() FROM catalogue.products p
     WHERE p.brand_id = $1 AND NOT EXISTS (SELECT 1 FROM catalogue.brand_claims c WHERE c.brand_id = $1 AND c.product_id = p.id)`,
    [brandId],
  );
  await deps.fundWallet(client, brandId, DEMO_WALLET_KOBO, 'staging-demo-opening-balance');
  return { shops };
}
