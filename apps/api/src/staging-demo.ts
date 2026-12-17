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

export interface DemoPhones {
  ownerPhone: string;
  brandPhone: string;
  // Optional testers: the demo distributor, a field agent, and an ops admin who is also the
  // agent's supervisor and Abuja's city manager.
  distributorPhone?: string;
  fieldPhone?: string;
  opsPhone?: string;
}

export function stagingDemo(env: Record<string, string | undefined>): DemoPhones | undefined {
  const ownerPhone = env.STAGING_DEMO_OWNER_PHONE;
  const brandPhone = env.STAGING_DEMO_BRAND_PHONE;
  const distributorPhone = env.STAGING_DEMO_DISTRIBUTOR_PHONE || undefined;
  const fieldPhone = env.STAGING_DEMO_FIELD_PHONE || undefined;
  const opsPhone = env.STAGING_DEMO_OPS_PHONE || undefined;
  if (!ownerPhone && !brandPhone) return undefined;
  if (env.NODE_ENV === 'production') throw new Error('The staging demo is not available in production');
  const phone = /^\+234\d{10}$/;
  if (!ownerPhone || !brandPhone || !phone.test(ownerPhone) || !phone.test(brandPhone) || [distributorPhone, fieldPhone, opsPhone].some((p) => p && !phone.test(p))) {
    throw new Error('STAGING_DEMO_OWNER_PHONE and STAGING_DEMO_BRAND_PHONE must both be +234 and 10 digits');
  }
  if (Boolean(fieldPhone) !== Boolean(opsPhone)) throw new Error('STAGING_DEMO_FIELD_PHONE and STAGING_DEMO_OPS_PHONE go together');
  return {
    ownerPhone,
    brandPhone,
    ...(distributorPhone ? { distributorPhone } : {}),
    ...(fieldPhone && opsPhone ? { fieldPhone, opsPhone } : {}),
  };
}

export const DEMO_DISTRIBUTOR = 'Northern Star Distributors';

export async function loadStagingDemo(
  client: PoolClient,
  deps: StagingDemoDependencies,
  phones: DemoPhones,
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
  let supplierId = (await client.query<{ id: string }>('SELECT id FROM supply.suppliers WHERE name = $1', [DEMO_DISTRIBUTOR])).rows[0]?.id;
  if (!supplierId) {
    supplierId = (
      await client.query<{ id: string }>(
        `INSERT INTO supply.suppliers (name, kind, cities, categories) VALUES ($1, 'distributor', $2, $3) RETURNING id`,
        [DEMO_DISTRIBUTOR, ['abuja', 'kaduna', 'kano'], [...new Set(PRODUCTS.map((p) => p[3]))]],
      )
    ).rows[0].id;
    await client.query(`INSERT INTO supply.supplier_reps (supplier_id, name) VALUES ($1, 'Sani Musa'), ($1, 'Hauwa Bello')`, [supplierId]);
  }
  const rep = (await client.query<{ id: string }>(`SELECT id FROM supply.supplier_reps WHERE supplier_id = $1 ORDER BY name DESC LIMIT 1`, [supplierId])).rows[0].id;
  for (const product of products) {
    await client.query(
      `INSERT INTO supply.supplier_offers (supplier_id, product_id, price_kobo, min_order_qty) VALUES ($1, $2, $3, 6)
       ON CONFLICT (supplier_id, product_id) DO NOTHING`,
      [supplierId, product.id, Math.floor(((priceOf.get(product.name) ?? 10_000) * 85) / 100)],
    );
  }
  if (phones.distributorPhone) {
    const distributorUser = await deps.userForPhone(client, phones.distributorPhone);
    await client.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'supplier', $2, 'supplier_admin') ON CONFLICT DO NOTHING`,
      [distributorUser, supplierId],
    );
  }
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
    await client.query(
      `INSERT INTO supply.supplier_stores (supplier_id, store_id, rep_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [supplierId, storeId, rep],
    );
    for (const [i, product] of products.entries()) {
      await client.query(
        `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty) VALUES ($1, $2, $3, $4)
         ON CONFLICT (store_id, product_id) DO NOTHING`,
        [storeId, product.id, priceOf.get(product.name), 12 + ((i * 7) % 30)],
      );
    }
  }

  if (phones.fieldPhone && phones.opsPhone) await loadFieldDemo(client, deps, phones.fieldPhone, phones.opsPhone);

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

// A hub in Abuja, the ops tester as supervisor and city manager, and an agent with a stocked bag
// and three shops planned for today.
async function loadFieldDemo(client: PoolClient, deps: StagingDemoDependencies, fieldPhone: string, opsPhone: string): Promise<void> {
  const hub = (
    await client.query<{ id: string }>(
      `INSERT INTO field.hubs (name, city, qr_stands, shelf_strips, door_stickers) VALUES ('Wuse hub', 'abuja', 60, 400, 150)
       ON CONFLICT (name) DO UPDATE SET name = excluded.name RETURNING id`,
    )
  ).rows[0].id;
  const ops = await deps.userForPhone(client, opsPhone);
  const agent = await deps.userForPhone(client, fieldPhone);
  for (const [user, role] of [
    [ops, 'ops_admin'],
    [ops, 'ops_field_supervisor'],
    [ops, 'ops_city_manager'],
    [agent, 'ops_field'],
  ]) {
    await client.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'chappi', '00000000-0000-7000-8000-00000000c4a9', $2) ON CONFLICT DO NOTHING`,
      [user, role],
    );
  }
  await client.query(
    `INSERT INTO field.people (user_id, name, kind, city, areas) VALUES ($1, 'Demo Supervisor', 'supervisor', 'abuja', '{Wuse 2,Garki}')
     ON CONFLICT (user_id) DO NOTHING`,
    [ops],
  );
  const added = await client.query(
    `INSERT INTO field.people (user_id, name, kind, city, areas, supervisor_id, hub_id, monthly_target, bag_qr_stands, bag_shelf_strips, bag_door_stickers)
     VALUES ($1, 'Demo Agent', 'agent', 'abuja', '{Wuse 2,Garki}', $2, $3, 40, 10, 60, 20) ON CONFLICT (user_id) DO NOTHING`,
    [agent, ops, hub],
  );
  if (!added.rowCount) return;
  const planned = [
    ['Iya Basira Provisions', 'Wuse 2', 'Behind the bus stop', 'Basira Lawal', '4417', 'field'],
    ['Musa Kiosk', 'Garki', 'Area 10 market gate', 'Musa Danjuma', '2280', 'rep_referral'],
    ['Blessing Mini Mart', 'Wuse 2', 'Opposite the pharmacy', 'Blessing Okafor', '9031', 'walk_in'],
  ];
  for (const [i, [shop, area, landmark, owner, last4, source]] of planned.entries()) {
    await client.query(
      `INSERT INTO field.prospects (agent_id, shop_name, area, landmark, planned_at, owner_name, phone_last4, source, referred_by)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' hours')::interval, $6, $7, $8, $9)`,
      [agent, shop, area, landmark, String(i + 1), owner, last4, source, source === 'rep_referral' ? 'Sani Musa' : null],
    );
  }
}
