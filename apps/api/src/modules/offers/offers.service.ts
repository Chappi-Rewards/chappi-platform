import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  MERCHANT_POINTS_DEFAULT_BPS,
  MERCHANT_POINTS_MAX_BPS,
  MERCHANT_POINTS_MIN_BPS,
  MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE,
  NEARBY_DEFAULT_RADIUS_METRES,
  NEARBY_MAX_RADIUS_METRES,
  NEARBY_MIN_RADIUS_METRES,
  OFFER_CONFIRMATION_EXPIRY_DAYS,
  SYNC_BATCH_MAX_CHANGES,
} from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { Caller } from '../../gateway.js';
import type { CatalogueService, Product } from '../catalogue/index.js';
import type { StoreRole } from '../identity/index.js';

export interface Store {
  id: string;
  name: string;
  type: 'independent' | 'chappi_store';
  city: 'abuja' | 'kaduna' | 'kano';
  area: string;
  landmark: string;
  location: { lat: number; lng: number };
  pointsRateBps: number;
  plan: 'basic' | 'pro';
}

export interface OpsStoreRow {
  id: string;
  name: string;
  owner_user_id: string;
  city: 'abuja' | 'kaduna' | 'kano';
  area: string;
  landmark: string;
  plan: 'basic' | 'pro';
  status: 'onboarding' | 'active' | 'suspended' | 'closed';
  created_at: Date;
}

export interface Offer {
  storeId: string;
  product: Product;
  priceKobo: number;
  stock: number;
  lastConfirmedAt: string;
  hidden: boolean;
  // Goes up with every change; an offline phone sends back the version it last saw.
  version: number;
}

export interface NearbyOffer {
  store: Store;
  priceKobo: number;
  stock: number;
  distanceM: number;
  // Equal distance (to the metre) and equal price give equal rank, whatever the store type.
  rank: number;
}

// A sale line priced from the store's own offer (Verification records the sale).
export interface PricedLine {
  offerId: string;
  productId: string;
  name: string;
  gtin: string | null;
  priceKobo: number;
}

export interface SyncResult {
  clientBatchId: string;
  applied: string[];
  conflicts: {
    clientId: string;
    productId: string;
    reason: string;
    current: Offer | null;
  }[];
}

export interface NewStore {
  ownerUserId: string;
  name: string;
  storeType: 'independent' | 'chappi_store';
  shopType: 'provisions' | 'pharmacy' | 'bukka' | 'beauty' | 'other';
  city: 'abuja' | 'kaduna' | 'kano';
  area: string;
  landmark?: string;
  lat: number;
  lng: number;
  // A store made during field onboarding stays out of shopper lists until it is activated.
  status?: 'onboarding' | 'active';
}

export interface OffersDependencies {
  pool: Pool;
  products: Pick<CatalogueService, 'sellable' | 'view'>;
  // The caller's role at a store (Identity).
  roleAt: (
    db: Pool | PoolClient,
    caller: Caller,
    storeId: string,
  ) => Promise<StoreRole | null>;
}

type Db = Pool | PoolClient;
const failure = (status: number, error: string, message: string) =>
  new HttpException({ error, message }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHOP_TYPES = new Set([
  'provisions',
  'pharmacy',
  'bukka',
  'beauty',
  'other',
]);
const CITIES = new Set(['abuja', 'kaduna', 'kano']);
// Who may change a shop's prices and stock (players.md: cashiers do not, unless granted).
const PRICE_SETTERS = new Set<StoreRole>(['owner', 'store_manager']);

function validOffer(
  price: unknown,
  stock: unknown,
  threshold: unknown,
): boolean {
  return (
    Number.isSafeInteger(price) &&
    (price as number) >= 1 &&
    Number.isSafeInteger(stock) &&
    (stock as number) >= 0 &&
    (threshold === undefined ||
      (Number.isSafeInteger(threshold) && (threshold as number) >= 0))
  );
}

const STORE_COLUMNS = `id, name, store_type, city, area_name, coalesce(landmark, '') AS landmark,
  extensions.st_y(location::extensions.geometry) AS lat, extensions.st_x(location::extensions.geometry) AS lng,
  points_rate_bps, plan`;

interface StoreRow {
  id: string;
  name: string;
  store_type: Store['type'];
  city: Store['city'];
  area_name: string;
  landmark: string;
  lat: number;
  lng: number;
  points_rate_bps: number;
  plan: Store['plan'];
}

const toStore = (row: StoreRow): Store => ({
  id: row.id,
  name: row.name,
  type: row.store_type,
  city: row.city,
  area: row.area_name,
  landmark: row.landmark,
  location: { lat: Number(row.lat), lng: Number(row.lng) },
  pointsRateBps: row.points_rate_bps,
  plan: row.plan,
});

interface OfferRow {
  id: string;
  store_id: string;
  product_id: string;
  price_kobo: string;
  stock_qty: number;
  low_stock_threshold: number;
  listed: boolean;
  hidden_reason: string | null;
  last_confirmed_at: Date;
  stale: boolean;
  version: string;
}

const OFFER_COLUMNS = `id, store_id, product_id, price_kobo, stock_qty, low_stock_threshold, listed, hidden_reason,
  version, last_confirmed_at, last_confirmed_at < now() - make_interval(days => ${OFFER_CONFIRMATION_EXPIRY_DAYS}) AS stale`;

// Layer 2 of the model: each store's own price and stock for catalogue products (model rule 2).
// Stock only changes through movements with a reason; the database applies them.
export class OffersService {
  constructor(private readonly deps: OffersDependencies) {}

  async createStore(client: PoolClient, input: NewStore): Promise<Store> {
    if (!SHOP_TYPES.has(input.shopType))
      throw new Error(`${input.shopType} is not a shop type`);
    if (!CITIES.has(input.city))
      throw new Error(`${input.city} is not a Chappi city`);
    if (!input.area.trim() || !input.name.trim())
      throw new Error('A store needs a name and an area');
    if (!(Math.abs(input.lat) <= 90 && Math.abs(input.lng) <= 180))
      throw new Error('A store needs a real location');
    const made = await client.query<StoreRow>(
      `INSERT INTO offers.stores (owner_user_id, name, store_type, shop_type, city, area_name, landmark, location, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               extensions.st_setsrid(extensions.st_makepoint($9, $8), 4326)::extensions.geography, $10)
       RETURNING ${STORE_COLUMNS}`,
      [
        input.ownerUserId,
        input.name.trim(),
        input.storeType,
        input.shopType,
        input.city,
        input.area.trim(),
        input.landmark?.trim() || null,
        input.lat,
        input.lng,
        input.status ?? 'active',
      ],
    );
    const store = toStore(made.rows[0]);
    await publishEvent(client, {
      schema: 'offers',
      aggregateType: 'store',
      aggregateId: store.id,
      eventType: 'store.created',
      payload: {
        storeId: store.id,
        ownerUserId: input.ownerUserId,
        city: store.city,
      },
    });
    return store;
  }

  async store(db: Db, storeId: string): Promise<Store> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    const found = await db.query<StoreRow>(
      `SELECT ${STORE_COLUMNS} FROM offers.stores WHERE id = $1 AND status <> 'closed'`,
      [storeId],
    );
    if (!found.rows[0]) throw failure(404, 'not_found', 'No such store');
    return toStore(found.rows[0]);
  }

  storeById(storeId: string): Promise<Store> {
    return this.store(this.deps.pool, storeId);
  }

  // Store names for other modules (the catalogue review queue, the sale code), on the caller's
  // connection when it has a transaction open.
  async nameOf(
    storeId: string,
    db: Db = this.deps.pool,
  ): Promise<string | null> {
    const found = await db.query<{ name: string }>(
      'SELECT name FROM offers.stores WHERE id = $1',
      [storeId],
    );
    return found.rows[0]?.name ?? null;
  }

  private async view(db: Db, row: OfferRow): Promise<Offer> {
    return {
      storeId: row.store_id,
      product: await this.deps.products.view(db, row.product_id),
      priceKobo: Number(row.price_kobo),
      stock: row.stock_qty,
      lastConfirmedAt: row.last_confirmed_at.toISOString(),
      hidden: !row.listed || row.stale,
      version: Number(row.version),
    };
  }

  async list(
    storeId: string,
    query: {
      q?: string;
      includeHidden?: boolean;
      cursor?: string;
      limit?: number;
    },
  ) {
    await this.store(this.deps.pool, storeId);
    const limit = Math.min(100, Math.max(1, query.limit ?? 50));
    const start = Math.max(0, Number(query.cursor ?? '0') || 0);
    const rows = await this.deps.pool.query<OfferRow>(
      `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 ORDER BY last_confirmed_at DESC, id`,
      [storeId],
    );
    const words = query.q?.trim().toLowerCase();
    const items: Offer[] = [];
    for (const row of rows.rows) {
      const offer = await this.view(this.deps.pool, row);
      if (offer.hidden && !query.includeHidden) continue;
      if (
        words &&
        !`${offer.product.brand} ${offer.product.name}`
          .toLowerCase()
          .includes(words)
      )
        continue;
      items.push(offer);
    }
    const page = items.slice(start, start + limit);
    return {
      items: page,
      nextCursor: start + limit < items.length ? String(start + limit) : null,
    };
  }

  // Sets a shop's price and stock for a product, adding it if new, and confirms the offer.
  // Stock moves by a counted movement; a fall to the low-stock threshold raises stock.low.
  async setOffer(
    client: PoolClient,
    caller: Caller,
    storeId: string,
    productId: string,
    body: Record<string, unknown>,
  ): Promise<Offer> {
    await this.store(client, storeId);
    const role = await this.deps.roleAt(client, caller, storeId);
    if (!role)
      throw failure(403, 'not_your_store', 'You do not work at this shop');
    if (!PRICE_SETTERS.has(role))
      throw failure(
        403,
        'not_allowed',
        'Only the owner or a store manager sets prices',
      );
    const { priceKobo, stock, lowStockThreshold } = body;
    if (!validOffer(priceKobo, stock, lowStockThreshold)) {
      throw failure(
        400,
        'invalid_offer',
        'Give a price above zero and a stock of 0 or more, in whole kobo and units',
      );
    }
    const product = await this.deps.products.sellable(client, productId);
    if (!product) throw failure(404, 'not_found', 'No such catalogue product');
    return this.apply(
      client,
      storeId,
      productId,
      priceKobo as number,
      stock as number,
      lowStockThreshold as number | undefined,
      null,
    );
  }

  // Writes one offer change: price, stock by a counted movement (keyed by the phone's change ID
  // when offline), threshold, and confirmation.
  private async apply(
    client: PoolClient,
    storeId: string,
    productId: string,
    priceKobo: number,
    stock: number,
    lowStockThreshold: number | undefined,
    clientId: string | null,
  ): Promise<Offer> {
    await client.query(
      `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty, low_stock_threshold)
       VALUES ($1, $2, $3, 0, $4) ON CONFLICT (store_id, product_id) DO NOTHING`,
      [storeId, productId, priceKobo, lowStockThreshold ?? 0],
    );
    const before = (
      await client.query<OfferRow>(
        `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 AND product_id = $2 FOR UPDATE`,
        [storeId, productId],
      )
    ).rows[0];
    const delta = stock - before.stock_qty;
    if (delta !== 0) {
      await client.query(
        `INSERT INTO offers.stock_movements (offer_id, delta, reason, client_id, occurred_at) VALUES ($1, $2, 'count', $3, now())`,
        [before.id, delta, clientId],
      );
    }
    // A confirmation brings back an offer hidden as stale; a store-level hide stays.
    const after = (
      await client.query<OfferRow>(
        `UPDATE offers.offers SET price_kobo = $2, low_stock_threshold = coalesce($3, low_stock_threshold), last_confirmed_at = now(),
           listed = CASE WHEN hidden_reason = 'missed_confirmations' THEN false ELSE true END,
           hidden_reason = CASE WHEN hidden_reason = 'missed_confirmations' THEN hidden_reason END,
           version = version + 1
         WHERE id = $1 RETURNING ${OFFER_COLUMNS}`,
        [before.id, priceKobo, lowStockThreshold ?? null],
      )
    ).rows[0];
    await publishEvent(client, {
      schema: 'offers',
      aggregateType: 'offer',
      aggregateId: after.id,
      eventType: 'offer.changed',
      payload: {
        offerId: after.id,
        storeId,
        productId,
        priceKobo,
        stock: after.stock_qty,
      },
    });
    await this.lowStock(client, before, after);
    return this.view(client, after);
  }

  // In-stock, confirmed offers for a product near a point, nearest first, then cheapest. The
  // store type plays no part (rule 9).
  async nearby(
    productId: string,
    at: { lat: unknown; lng: unknown; radiusM?: unknown; limit?: number },
  ): Promise<{ items: NearbyOffer[] }> {
    const lat = Number(at.lat);
    const lng = Number(at.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      throw failure(400, 'invalid_location', 'Give lat and lng');
    }
    const radius =
      at.radiusM === undefined
        ? NEARBY_DEFAULT_RADIUS_METRES
        : Number(at.radiusM);
    if (
      !Number.isFinite(radius) ||
      radius < NEARBY_MIN_RADIUS_METRES ||
      radius > NEARBY_MAX_RADIUS_METRES
    ) {
      throw failure(
        400,
        'invalid_radius',
        `The radius is ${NEARBY_MIN_RADIUS_METRES} to ${NEARBY_MAX_RADIUS_METRES} metres`,
      );
    }
    if (!UUID.test(productId)) return { items: [] };
    const limit = Math.min(50, Math.max(1, at.limit ?? 20));
    const rows = await this.deps.pool.query<
      StoreRow & {
        price_kobo: string;
        stock_qty: number;
        distance: number;
        rank: string;
      }
    >(
      `WITH here AS (SELECT extensions.st_setsrid(extensions.st_makepoint($3, $2), 4326)::extensions.geography AS g),
       found AS (
         SELECT s.id, s.name, s.store_type, s.city, s.area_name, coalesce(s.landmark, '') AS landmark,
                extensions.st_y(s.location::extensions.geometry) AS lat, extensions.st_x(s.location::extensions.geometry) AS lng,
                s.points_rate_bps, s.plan, o.price_kobo, o.stock_qty,
                extensions.st_distance(s.location, here.g) AS distance
         FROM offers.offers o JOIN offers.stores s ON s.id = o.store_id, here
         WHERE o.product_id = $1 AND o.listed AND o.stock_qty > 0
           AND o.last_confirmed_at > now() - make_interval(days => $5)
           AND s.status = 'active' AND extensions.st_dwithin(s.location, here.g, $4))
       SELECT *, dense_rank() OVER (ORDER BY round(distance), price_kobo) AS rank
       FROM found ORDER BY round(distance), price_kobo, id LIMIT $6`,
      [productId, lat, lng, radius, OFFER_CONFIRMATION_EXPIRY_DAYS, limit],
    );
    return {
      items: rows.rows.map((row) => ({
        store: toStore(row),
        priceKobo: Number(row.price_kobo),
        stock: row.stock_qty,
        distanceM: Math.round(Number(row.distance)),
        rank: Number(row.rank),
      })),
    };
  }

  // Offline changes from a phone. Each names the offer version the phone last saw; a change to an
  // offer changed since is returned as a conflict with the offer as it is now. The same batch
  // sent again gets its first answer and changes nothing.
  async sync(
    client: PoolClient,
    caller: Caller,
    storeId: string,
    body: Record<string, unknown>,
  ): Promise<SyncResult> {
    await this.store(client, storeId);
    const role = await this.deps.roleAt(client, caller, storeId);
    if (!role)
      throw failure(403, 'not_your_store', 'You do not work at this shop');
    if (!PRICE_SETTERS.has(role))
      throw failure(
        403,
        'not_allowed',
        'Only the owner or a store manager sets prices',
      );
    const { clientBatchId, changes } = body;
    if (
      typeof clientBatchId !== 'string' ||
      !UUID.test(clientBatchId) ||
      !Array.isArray(changes) ||
      changes.length > SYNC_BATCH_MAX_CHANGES
    ) {
      throw failure(
        400,
        'invalid_batch',
        `A batch has a clientBatchId and up to ${SYNC_BATCH_MAX_CHANGES} changes`,
      );
    }
    for (const change of changes as Record<string, unknown>[]) {
      if (
        typeof change?.clientId !== 'string' ||
        !UUID.test(change.clientId) ||
        typeof change.productId !== 'string' ||
        !(
          change.knownVersion === null ||
          Number.isSafeInteger(change.knownVersion)
        ) ||
        !validOffer(change.priceKobo, change.stock, change.lowStockThreshold)
      ) {
        throw failure(
          400,
          'invalid_batch',
          'Each change has a clientId, productId, knownVersion, priceKobo and stock',
        );
      }
    }
    const earlier = await client.query<{ result: SyncResult }>(
      'SELECT result FROM offers.sync_batches WHERE client_batch_id = $1 AND store_id = $2',
      [clientBatchId, storeId],
    );
    if (earlier.rows[0]) return earlier.rows[0].result;
    const result: SyncResult = { clientBatchId, applied: [], conflicts: [] };
    for (const change of changes as {
      clientId: string;
      productId: string;
      knownVersion: number | null;
      priceKobo: number;
      stock: number;
      lowStockThreshold?: number;
    }[]) {
      const current = await client.query<OfferRow>(
        `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 AND product_id = $2 FOR UPDATE`,
        [storeId, change.productId],
      );
      const row = current.rows[0];
      const seen = row ? Number(row.version) : null;
      if (seen !== change.knownVersion) {
        result.conflicts.push({
          clientId: change.clientId,
          productId: change.productId,
          reason: 'changed_since',
          current: row ? await this.view(client, row) : null,
        });
        continue;
      }
      if (!(await this.deps.products.sellable(client, change.productId))) {
        result.conflicts.push({
          clientId: change.clientId,
          productId: change.productId,
          reason: 'no_product',
          current: null,
        });
        continue;
      }
      await this.apply(
        client,
        storeId,
        change.productId,
        change.priceKobo,
        change.stock,
        change.lowStockThreshold,
        change.clientId,
      );
      result.applied.push(change.clientId);
    }
    await client.query(
      `INSERT INTO offers.sync_batches (store_id, client_batch_id, changes, conflicts, sent_by, device_id, result)
       VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
      [
        storeId,
        clientBatchId,
        changes.length,
        result.conflicts.length,
        caller.id,
        JSON.stringify(result),
      ],
    );
    return result;
  }

  // The store's offers for the products of a sale, keyed by product. A product the store has no
  // offer for is left out, so the caller can refuse the line.
  async priceLines(
    db: Db,
    storeId: string,
    productIds: string[],
  ): Promise<Map<string, PricedLine>> {
    const ids = productIds.filter((id) => UUID.test(id));
    const found = await db.query<{
      id: string;
      product_id: string;
      price_kobo: string;
    }>(
      'SELECT id, product_id, price_kobo FROM offers.offers WHERE store_id = $1 AND product_id = ANY($2::uuid[])',
      [storeId, ids],
    );
    const priced = new Map<string, PricedLine>();
    for (const row of found.rows) {
      const product = await this.deps.products.view(db, row.product_id);
      priced.set(row.product_id, {
        offerId: row.id,
        productId: row.product_id,
        name: product.size ? `${product.name} ${product.size}` : product.name,
        gtin: product.gtin ?? null,
        priceKobo: Number(row.price_kobo),
      });
    }
    return priced;
  }

  // Active stores in the cities that list any of the products in stock (campaign matching).
  async storesStocking(db: Db, productIds: string[], cities: string[]): Promise<{ id: string; city: string; area: string }[]> {
    const found = await db.query<{ id: string; city: string; area_name: string }>(
      `SELECT DISTINCT s.id, s.city, s.area_name FROM offers.stores s
       JOIN offers.offers o ON o.store_id = s.id
       WHERE s.status = 'active' AND s.city = ANY($2::text[]) AND o.product_id = ANY($1::uuid[]) AND o.listed AND o.stock_qty > 0
       ORDER BY s.id`,
      [productIds.filter((id) => UUID.test(id)), cities],
    );
    return found.rows.map((r) => ({ id: r.id, city: r.city, area: r.area_name }));
  }

  // What a shopper can order from a store: each listed offer for the products, with its price
  // and the units in stock. A product the store does not list is left out.
  async orderable(
    db: Db,
    storeId: string,
    productIds: string[],
  ): Promise<Map<string, PricedLine & { stock: number }>> {
    const ids = productIds.filter((id) => UUID.test(id));
    const found = await db.query<{ product_id: string; stock_qty: number }>(
      'SELECT product_id, stock_qty FROM offers.offers WHERE store_id = $1 AND product_id = ANY($2::uuid[]) AND listed',
      [storeId, ids],
    );
    const priced = await this.priceLines(db, storeId, found.rows.map((r) => r.product_id));
    const result = new Map<string, PricedLine & { stock: number }>();
    for (const row of found.rows) {
      const line = priced.get(row.product_id);
      if (line) result.set(row.product_id, { ...line, stock: row.stock_qty });
    }
    return result;
  }

  // Chappi shops for the shopper app: the nearest first when the shopper shares a location,
  // within the radius; otherwise every active shop by name.
  async listStores(at: { lat?: unknown; lng?: unknown; radiusM?: unknown; limit?: number } = {}): Promise<{
    items: (Store & { distanceM: number | null })[];
  }> {
    const limit = Math.min(100, Math.max(1, at.limit ?? 50));
    const located = at.lat !== undefined || at.lng !== undefined;
    if (!located) {
      const rows = await this.deps.pool.query<StoreRow>(
        `SELECT ${STORE_COLUMNS} FROM offers.stores WHERE status = 'active' ORDER BY name, id LIMIT $1`,
        [limit],
      );
      return { items: rows.rows.map((r) => ({ ...toStore(r), distanceM: null })) };
    }
    const lat = Number(at.lat);
    const lng = Number(at.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw failure(400, 'invalid_location', 'Give lat and lng');
    }
    const radius = at.radiusM === undefined ? NEARBY_DEFAULT_RADIUS_METRES : Number(at.radiusM);
    if (!Number.isFinite(radius) || radius < NEARBY_MIN_RADIUS_METRES || radius > NEARBY_MAX_RADIUS_METRES) {
      throw failure(400, 'invalid_radius', `The radius is ${NEARBY_MIN_RADIUS_METRES} to ${NEARBY_MAX_RADIUS_METRES} metres`);
    }
    const rows = await this.deps.pool.query<StoreRow & { distance: number }>(
      `WITH here AS (SELECT extensions.st_setsrid(extensions.st_makepoint($2, $1), 4326)::extensions.geography AS g)
       SELECT ${STORE_COLUMNS}, extensions.st_distance(location, here.g) AS distance
       FROM offers.stores, here
       WHERE status = 'active' AND extensions.st_dwithin(location, here.g, $3)
       ORDER BY distance, id LIMIT $4`,
      [lat, lng, radius, limit],
    );
    return { items: rows.rows.map((r) => ({ ...toStore(r), distanceM: Math.round(Number(r.distance)) })) };
  }

  // The lowest current price of each product at any active shop with it in stock and
  // confirmed, for shopping list estimates. Products nobody stocks are left out.
  async lowestPrices(db: Db, productIds: string[]): Promise<Map<string, number>> {
    const found = await db.query<{ product_id: string; price: string }>(
      `SELECT o.product_id, min(o.price_kobo) AS price
       FROM offers.offers o JOIN offers.stores s ON s.id = o.store_id
       WHERE o.product_id = ANY($1::uuid[]) AND o.listed AND o.stock_qty > 0 AND s.status = 'active'
         AND o.last_confirmed_at > now() - make_interval(days => $2)
       GROUP BY o.product_id`,
      [productIds.filter((id) => UUID.test(id)), OFFER_CONFIRMATION_EXPIRY_DAYS],
    );
    return new Map(found.rows.map((r) => [r.product_id, Number(r.price)]));
  }

  // The points a store gives on each sale, in basis points (the Ledger posts them).
  async pointsRateOf(db: Db, storeId: string): Promise<number> {
    const found = await db.query<{ rate: number }>('SELECT points_rate_bps AS rate FROM offers.stores WHERE id = $1', [storeId]);
    return found.rows[0]?.rate ?? MERCHANT_POINTS_DEFAULT_BPS;
  }

  // The owner sets the store's points rate within the allowed range. It applies to sales
  // verified from then on.
  async setPointsRate(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>): Promise<Store> {
    await this.store(client, storeId);
    const role = await this.deps.roleAt(client, caller, storeId);
    if (!role) throw failure(403, 'not_your_store', 'You do not work at this shop');
    if (role !== 'owner') throw failure(403, 'not_allowed', 'Only the owner sets the points rate');
    const rate = body.pointsRateBps;
    if (!Number.isSafeInteger(rate) || (rate as number) < MERCHANT_POINTS_MIN_BPS || (rate as number) > MERCHANT_POINTS_MAX_BPS) {
      throw failure(400, 'invalid_rate', `The points rate is ${MERCHANT_POINTS_MIN_BPS} to ${MERCHANT_POINTS_MAX_BPS} basis points`);
    }
    const before = await this.pointsRateOf(client, storeId);
    await client.query('UPDATE offers.stores SET points_rate_bps = $2 WHERE id = $1', [storeId, rate]);
    if (before !== rate) {
      await publishEvent(client, {
        schema: 'offers', aggregateType: 'store', aggregateId: storeId, eventType: 'store.points_rate_changed',
        payload: { storeId, fromBps: before, toBps: rate, by: caller.id },
      });
    }
    return this.store(client, storeId);
  }

  // Recorded stock of each product as it stood before a sale took its units off, whether or not
  // the sale has been applied yet (Fraud's stock ceiling). Products the store has no offer for
  // are left out.
  async stockBefore(db: Db, storeId: string, saleId: string, productIds: string[]): Promise<Map<string, number>> {
    const found = await db.query<{ product_id: string; stock: number }>(
      `SELECT o.product_id, o.stock_qty - coalesce((SELECT sum(m.delta) FROM offers.stock_movements m
                WHERE m.offer_id = o.id AND m.reason = 'sale' AND m.source_ref = $2), 0)::int AS stock
       FROM offers.offers o WHERE o.store_id = $1 AND o.product_id = ANY($3::uuid[])`,
      [storeId, saleId, productIds.filter((id) => UUID.test(id))],
    );
    return new Map(found.rows.map((r) => [r.product_id, Number(r.stock)]));
  }

  // A verified sale takes its units off the store's stock, never below zero: a shop that sells
  // more than it recorded has its count corrected at the next stock take. Read from
  // sale.verified; a sale already applied is skipped.
  async takeSaleStock(
    client: PoolClient,
    sale: {
      saleId: string;
      storeId: string;
      verifiedAt: string;
      lines: { productId: string; quantity: number }[];
    },
  ): Promise<void> {
    for (const line of sale.lines) {
      const found = await client.query<OfferRow>(
        `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 AND product_id = $2 FOR UPDATE`,
        [sale.storeId, line.productId],
      );
      const before = found.rows[0];
      if (!before) continue;
      const applied = await client.query(
        `SELECT 1 FROM offers.stock_movements WHERE offer_id = $1 AND reason = 'sale' AND source_ref = $2`,
        [before.id, sale.saleId],
      );
      const take = Math.min(line.quantity, before.stock_qty);
      if (applied.rows[0] || take === 0) continue;
      await client.query(
        `INSERT INTO offers.stock_movements (offer_id, delta, reason, source_ref, occurred_at) VALUES ($1, $2, 'sale', $3, $4)`,
        [before.id, -take, sale.saleId, sale.verifiedAt],
      );
      const after = (
        await client.query<OfferRow>(
          `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE id = $1`,
          [before.id],
        )
      ).rows[0];
      await this.lowStock(client, before, after);
    }
  }

  // Ops console: stores by name and city, with their owner and status.
  async forOps(db: Db, query: { q?: string; city?: string; offset: number; limit: number }): Promise<OpsStoreRow[]> {
    const found = await db.query<OpsStoreRow>(
      `SELECT id, name, owner_user_id, city, coalesce(area_name, '') AS area, coalesce(landmark, '') AS landmark, plan, status, created_at
       FROM offers.stores WHERE status <> 'closed' AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%') AND ($2::text IS NULL OR city = $2)
       ORDER BY name, id OFFSET $3 LIMIT $4`,
      [query.q?.trim() || null, query.city || null, query.offset, query.limit],
    );
    return found.rows;
  }

  async opsStore(db: Db, storeId: string): Promise<OpsStoreRow | null> {
    const found = await db.query<OpsStoreRow>(
      `SELECT id, name, owner_user_id, city, coalesce(area_name, '') AS area, coalesce(landmark, '') AS landmark, plan, status, created_at
       FROM offers.stores WHERE id = $1`,
      [storeId],
    );
    return found.rows[0] ?? null;
  }

  // Ops suspends a store (it leaves shopper lists) or reinstates it.
  async setStatus(client: PoolClient, storeId: string, status: 'active' | 'suspended', reason: string): Promise<void> {
    await client.query(`UPDATE offers.stores SET status = $2, updated_at = now() WHERE id = $1`, [storeId, status]);
    await publishEvent(client, { schema: 'offers', aggregateType: 'store', aggregateId: storeId, eventType: `store.${status === 'active' ? 'reinstated' : 'suspended'}`, payload: { storeId, reason } });
  }

  // Field onboarding finished: the store starts trading and shows to shoppers.
  async activate(client: PoolClient, storeId: string): Promise<void> {
    const done = await client.query(`UPDATE offers.stores SET status = 'active', updated_at = now() WHERE id = $1 AND status = 'onboarding'`, [storeId]);
    if (done.rowCount) {
      await publishEvent(client, { schema: 'offers', aggregateType: 'store', aggregateId: storeId, eventType: 'store.activated', payload: { storeId } });
    }
  }

  async offerCount(db: Db, storeId: string): Promise<number> {
    const found = await db.query<{ n: string }>('SELECT count(*) AS n FROM offers.offers WHERE store_id = $1', [storeId]);
    return Number(found.rows[0].n);
  }

  // Active stores in a city, for random audits.
  async activeIn(db: Db, city: string): Promise<{ id: string; name: string; area: string }[]> {
    const found = await db.query<{ id: string; name: string; area_name: string }>(
      `SELECT id, name, area_name FROM offers.stores WHERE status = 'active' AND city = $1 ORDER BY id`,
      [city],
    );
    return found.rows.map((r) => ({ id: r.id, name: r.name, area: r.area_name }));
  }

  // When the store joined and how many stock confirmations it has missed (Credit rail facts).
  async creditFacts(db: Db, storeId: string): Promise<{ openedAt: Date; missedConfirmations: number }> {
    const found = await db.query<{ created_at: Date; missed: string }>(
      `SELECT s.created_at, coalesce((SELECT sum(o.missed_confirmations) FROM offers.offers o WHERE o.store_id = s.id), 0) AS missed
       FROM offers.stores s WHERE s.id = $1`,
      [storeId],
    );
    if (!found.rows[0]) throw new Error(`No store ${storeId}`);
    return { openedAt: found.rows[0].created_at, missedConfirmations: Number(found.rows[0].missed) };
  }

  // Goods a store confirmed receiving from a restock order go into its stock, once per order and
  // product. A product the store has no offer for is left for the owner to add with a price.
  async receiveRestock(
    client: PoolClient,
    receipt: { restockId: string; storeId: string; at: Date; lines: { productId: string; quantity: number }[] },
  ): Promise<void> {
    for (const line of receipt.lines) {
      if (line.quantity <= 0) continue;
      const found = await client.query<OfferRow>(
        `SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 AND product_id = $2 FOR UPDATE`,
        [receipt.storeId, line.productId],
      );
      if (!found.rows[0]) continue;
      const before = found.rows[0];
      const applied = await client.query(
        `SELECT 1 FROM offers.stock_movements WHERE offer_id = $1 AND reason = 'restock' AND source_ref = $2`,
        [before.id, receipt.restockId],
      );
      if (applied.rows[0]) continue;
      await client.query(
        `INSERT INTO offers.stock_movements (offer_id, delta, reason, source_ref, occurred_at) VALUES ($1, $2, 'restock', $3, $4)`,
        [before.id, line.quantity, receipt.restockId, receipt.at],
      );
    }
  }

  private async lowStock(
    client: PoolClient,
    before: OfferRow,
    after: OfferRow,
  ): Promise<void> {
    const threshold = after.low_stock_threshold;
    if (
      threshold > 0 &&
      after.stock_qty <= threshold &&
      before.stock_qty > threshold
    ) {
      await publishEvent(client, {
        schema: 'offers',
        aggregateType: 'offer',
        aggregateId: after.id,
        eventType: 'stock.low',
        payload: {
          offerId: after.id,
          storeId: after.store_id,
          productId: after.product_id,
          stock: after.stock_qty,
          threshold,
        },
      });
    }
  }

  // Hides offers unconfirmed past OFFER_CONFIRMATION_EXPIRY_DAYS; run by a scheduled worker.
  async hideStale(client: PoolClient): Promise<number> {
    const hidden = await client.query<{ id: string; store_id: string }>(
      `UPDATE offers.offers SET listed = false, hidden_reason = 'stale'
       WHERE listed AND last_confirmed_at < now() - make_interval(days => $1) RETURNING id, store_id`,
      [OFFER_CONFIRMATION_EXPIRY_DAYS],
    );
    for (const row of hidden.rows) {
      await publishEvent(client, {
        schema: 'offers',
        aggregateType: 'offer',
        aggregateId: row.id,
        eventType: 'offer.hidden',
        payload: { offerId: row.id, storeId: row.store_id, reason: 'stale' },
      });
    }
    return hidden.rowCount ?? 0;
  }

  // Orders (T19) count each order a store fails to confirm in time; at the limit the store's
  // offers are hidden until ops or the store clears the count.
  async recordMissedConfirmation(
    client: PoolClient,
    storeId: string,
  ): Promise<{ missed: number; hidden: boolean }> {
    const counted = await client.query<{ missed: number }>(
      `UPDATE offers.stores SET missed_confirmations = missed_confirmations + 1 WHERE id = $1 RETURNING missed_confirmations AS missed`,
      [storeId],
    );
    const missed = counted.rows[0]?.missed;
    if (missed === undefined) throw failure(404, 'not_found', 'No such store');
    const hidden = missed >= MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE;
    if (hidden) {
      const offers = await client.query<{ id: string }>(
        `UPDATE offers.offers SET listed = false, hidden_reason = 'missed_confirmations'
         WHERE store_id = $1 AND (listed OR hidden_reason = 'stale') RETURNING id`,
        [storeId],
      );
      for (const row of offers.rows) {
        await publishEvent(client, {
          schema: 'offers',
          aggregateType: 'offer',
          aggregateId: row.id,
          eventType: 'offer.hidden',
          payload: { offerId: row.id, storeId, reason: 'missed_confirmations' },
        });
      }
    }
    return { missed, hidden };
  }

  async clearMissedConfirmations(
    client: PoolClient,
    storeId: string,
  ): Promise<void> {
    await client.query(
      'UPDATE offers.stores SET missed_confirmations = 0 WHERE id = $1',
      [storeId],
    );
    await client.query(
      `UPDATE offers.offers SET listed = true, hidden_reason = NULL WHERE store_id = $1 AND hidden_reason = 'missed_confirmations'`,
      [storeId],
    );
  }

  // A catalogue merge: offers move to the product kept. A store that sold both keeps one offer,
  // with both stocks; the old offer empties and is hidden.
  async moveProduct(
    client: PoolClient,
    fromId: string,
    intoId: string,
  ): Promise<void> {
    await client.query(
      `UPDATE offers.offers o SET product_id = $2
       WHERE product_id = $1 AND NOT EXISTS (SELECT 1 FROM offers.offers k WHERE k.store_id = o.store_id AND k.product_id = $2)`,
      [fromId, intoId],
    );
    const both = await client.query<{
      old_id: string;
      kept_id: string;
      stock: number;
    }>(
      `SELECT o.id AS old_id, k.id AS kept_id, o.stock_qty AS stock FROM offers.offers o
       JOIN offers.offers k ON k.store_id = o.store_id AND k.product_id = $2
       WHERE o.product_id = $1 FOR UPDATE OF o, k`,
      [fromId, intoId],
    );
    for (const row of both.rows) {
      if (row.stock > 0) {
        await client.query(
          `INSERT INTO offers.stock_movements (offer_id, delta, reason, occurred_at) VALUES ($1, $2, 'adjustment', now()), ($3, $4, 'adjustment', now())`,
          [row.old_id, -row.stock, row.kept_id, row.stock],
        );
      }
      await client.query(
        `UPDATE offers.offers SET listed = false, hidden_reason = 'merchant' WHERE id = $1`,
        [row.old_id],
      );
    }
  }
}
