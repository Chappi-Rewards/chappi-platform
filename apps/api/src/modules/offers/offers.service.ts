import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE,
  OFFER_CONFIRMATION_EXPIRY_DAYS,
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

export interface Offer {
  storeId: string;
  product: Product;
  priceKobo: number;
  stock: number;
  lastConfirmedAt: string;
  hidden: boolean;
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
}

export interface OffersDependencies {
  pool: Pool;
  products: Pick<CatalogueService, 'sellable' | 'view'>;
  // The caller's role at a store (Identity).
  roleAt: (db: Pool | PoolClient, caller: Caller, storeId: string) => Promise<StoreRole | null>;
}

type Db = Pool | PoolClient;
const failure = (status: number, error: string, message: string) => new HttpException({ error, message }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHOP_TYPES = new Set(['provisions', 'pharmacy', 'bukka', 'beauty', 'other']);
const CITIES = new Set(['abuja', 'kaduna', 'kano']);
// Who may change a shop's prices and stock (players.md: cashiers do not, unless granted).
const PRICE_SETTERS = new Set<StoreRole>(['owner', 'store_manager']);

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
}

const OFFER_COLUMNS = `id, store_id, product_id, price_kobo, stock_qty, low_stock_threshold, listed, hidden_reason,
  last_confirmed_at, last_confirmed_at < now() - make_interval(days => ${OFFER_CONFIRMATION_EXPIRY_DAYS}) AS stale`;

// Layer 2 of the model: each store's own price and stock for catalogue products (model rule 2).
// Stock only changes through movements with a reason; the database applies them.
export class OffersService {
  constructor(private readonly deps: OffersDependencies) {}

  async createStore(client: PoolClient, input: NewStore): Promise<Store> {
    if (!SHOP_TYPES.has(input.shopType)) throw new Error(`${input.shopType} is not a shop type`);
    if (!CITIES.has(input.city)) throw new Error(`${input.city} is not a Chappi city`);
    if (!input.area.trim() || !input.name.trim()) throw new Error('A store needs a name and an area');
    if (!(Math.abs(input.lat) <= 90 && Math.abs(input.lng) <= 180)) throw new Error('A store needs a real location');
    const made = await client.query<StoreRow>(
      `INSERT INTO offers.stores (owner_user_id, name, store_type, shop_type, city, area_name, landmark, location, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               extensions.st_setsrid(extensions.st_makepoint($9, $8), 4326)::extensions.geography, 'active')
       RETURNING ${STORE_COLUMNS}`,
      [input.ownerUserId, input.name.trim(), input.storeType, input.shopType, input.city, input.area.trim(),
        input.landmark?.trim() || null, input.lat, input.lng],
    );
    const store = toStore(made.rows[0]);
    await publishEvent(client, {
      schema: 'offers', aggregateType: 'store', aggregateId: store.id, eventType: 'store.created',
      payload: { storeId: store.id, ownerUserId: input.ownerUserId, city: store.city },
    });
    return store;
  }

  async store(db: Db, storeId: string): Promise<Store> {
    if (!UUID.test(storeId)) throw failure(404, 'not_found', 'No such store');
    const found = await db.query<StoreRow>(`SELECT ${STORE_COLUMNS} FROM offers.stores WHERE id = $1 AND status <> 'closed'`, [storeId]);
    if (!found.rows[0]) throw failure(404, 'not_found', 'No such store');
    return toStore(found.rows[0]);
  }

  storeById(storeId: string): Promise<Store> {
    return this.store(this.deps.pool, storeId);
  }

  // Store names for other modules (the catalogue review queue).
  async nameOf(storeId: string): Promise<string | null> {
    const found = await this.deps.pool.query<{ name: string }>('SELECT name FROM offers.stores WHERE id = $1', [storeId]);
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
    };
  }

  async list(storeId: string, query: { q?: string; includeHidden?: boolean; cursor?: string; limit?: number }) {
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
      if (words && !`${offer.product.brand} ${offer.product.name}`.toLowerCase().includes(words)) continue;
      items.push(offer);
    }
    const page = items.slice(start, start + limit);
    return { items: page, nextCursor: start + limit < items.length ? String(start + limit) : null };
  }

  // Sets a shop's price and stock for a product, adding it if new, and confirms the offer.
  // Stock moves by a counted movement; a fall to the low-stock threshold raises stock.low.
  async setOffer(client: PoolClient, caller: Caller, storeId: string, productId: string, body: Record<string, unknown>): Promise<Offer> {
    await this.store(client, storeId);
    const role = await this.deps.roleAt(client, caller, storeId);
    if (!role) throw failure(403, 'not_your_store', 'You do not work at this shop');
    if (!PRICE_SETTERS.has(role)) throw failure(403, 'not_allowed', 'Only the owner or a store manager sets prices');
    const { priceKobo, stock, lowStockThreshold } = body;
    if (
      !Number.isSafeInteger(priceKobo) || (priceKobo as number) < 1 ||
      !Number.isSafeInteger(stock) || (stock as number) < 0 ||
      (lowStockThreshold !== undefined && (!Number.isSafeInteger(lowStockThreshold) || (lowStockThreshold as number) < 0))
    ) {
      throw failure(400, 'invalid_offer', 'Give a price above zero and a stock of 0 or more, in whole kobo and units');
    }
    const product = await this.deps.products.sellable(client, productId);
    if (!product) throw failure(404, 'not_found', 'No such catalogue product');
    await client.query(
      `INSERT INTO offers.offers (store_id, product_id, price_kobo, stock_qty, low_stock_threshold)
       VALUES ($1, $2, $3, 0, $4) ON CONFLICT (store_id, product_id) DO NOTHING`,
      [storeId, productId, priceKobo, lowStockThreshold ?? 0],
    );
    const before = (
      await client.query<OfferRow>(`SELECT ${OFFER_COLUMNS} FROM offers.offers WHERE store_id = $1 AND product_id = $2 FOR UPDATE`, [
        storeId,
        productId,
      ])
    ).rows[0];
    const delta = (stock as number) - before.stock_qty;
    if (delta !== 0) {
      await client.query(
        `INSERT INTO offers.stock_movements (offer_id, delta, reason, occurred_at) VALUES ($1, $2, 'count', now())`,
        [before.id, delta],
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
      schema: 'offers', aggregateType: 'offer', aggregateId: after.id, eventType: 'offer.changed',
      payload: { offerId: after.id, storeId, productId, priceKobo, stock: after.stock_qty },
    });
    await this.lowStock(client, before, after);
    return this.view(client, after);
  }

  private async lowStock(client: PoolClient, before: OfferRow, after: OfferRow): Promise<void> {
    const threshold = after.low_stock_threshold;
    if (threshold > 0 && after.stock_qty <= threshold && before.stock_qty > threshold) {
      await publishEvent(client, {
        schema: 'offers', aggregateType: 'offer', aggregateId: after.id, eventType: 'stock.low',
        payload: { offerId: after.id, storeId: after.store_id, productId: after.product_id, stock: after.stock_qty, threshold },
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
        schema: 'offers', aggregateType: 'offer', aggregateId: row.id, eventType: 'offer.hidden',
        payload: { offerId: row.id, storeId: row.store_id, reason: 'stale' },
      });
    }
    return hidden.rowCount ?? 0;
  }

  // Orders (T19) count each order a store fails to confirm in time; at the limit the store's
  // offers are hidden until ops or the store clears the count.
  async recordMissedConfirmation(client: PoolClient, storeId: string): Promise<{ missed: number; hidden: boolean }> {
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
          schema: 'offers', aggregateType: 'offer', aggregateId: row.id, eventType: 'offer.hidden',
          payload: { offerId: row.id, storeId, reason: 'missed_confirmations' },
        });
      }
    }
    return { missed, hidden };
  }

  async clearMissedConfirmations(client: PoolClient, storeId: string): Promise<void> {
    await client.query('UPDATE offers.stores SET missed_confirmations = 0 WHERE id = $1', [storeId]);
    await client.query(
      `UPDATE offers.offers SET listed = true, hidden_reason = NULL WHERE store_id = $1 AND hidden_reason = 'missed_confirmations'`,
      [storeId],
    );
  }

  // A catalogue merge: offers move to the product kept. A store that sold both keeps one offer,
  // with both stocks; the old offer empties and is hidden.
  async moveProduct(client: PoolClient, fromId: string, intoId: string): Promise<void> {
    await client.query(
      `UPDATE offers.offers o SET product_id = $2
       WHERE product_id = $1 AND NOT EXISTS (SELECT 1 FROM offers.offers k WHERE k.store_id = o.store_id AND k.product_id = $2)`,
      [fromId, intoId],
    );
    const both = await client.query<{ old_id: string; kept_id: string; stock: number }>(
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
      await client.query(`UPDATE offers.offers SET listed = false, hidden_reason = 'merchant' WHERE id = $1`, [row.old_id]);
    }
  }
}
