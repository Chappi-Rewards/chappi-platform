import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { MERCHANT_POINTS_DEFAULT_BPS, POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;

export interface ShoppingItem {
  id: string;
  productId: string;
  name: string;
  quantity: number;
  // The lowest current price at any Chappi shop with it in stock; null when none has it.
  priceKobo: number | null;
  available: boolean;
}

export interface ShoppingList {
  items: ShoppingItem[];
  // What the available items cost at those prices, and the points a shop at the default rate
  // would give; null for an empty list.
  estimate: { totalKobo: number; points: number } | null;
}

export interface ShoppingListDependencies {
  pool: Pool;
  // The product's name and whether it can be sold (Catalogue).
  products: { sellable(db: Db, productId: string): Promise<{ name: string; size?: string | null } | null> };
  // Lowest current prices (Offers and stock).
  prices: { lowestPrices(db: Db, productIds: string[]): Promise<Map<string, number>> };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_QUANTITY = 999;

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

// The shopper's shopping list on the master catalogue, priced from live offers so each item
// shows what it costs nearby. Sending a list to a shop as a pickup order comes with Orders.
export class ShoppingLists {
  constructor(private readonly deps: ShoppingListDependencies) {}

  async view(db: Db, customerId: string): Promise<ShoppingList> {
    const lines = await db.query<{ product_id: string; quantity: number }>(
      `SELECT l.product_id, l.quantity FROM orders.shopping_list_lines l
       JOIN orders.shopping_lists s ON s.id = l.list_id
       WHERE s.customer_user_id = $1 AND s.archived_at IS NULL ORDER BY l.added_at, l.product_id`,
      [customerId],
    );
    const prices = await this.deps.prices.lowestPrices(db, lines.rows.map((l) => l.product_id));
    const items: ShoppingItem[] = [];
    for (const line of lines.rows) {
      const product = await this.deps.products.sellable(db, line.product_id);
      if (!product) continue;
      const price = prices.get(line.product_id) ?? null;
      items.push({
        id: line.product_id,
        productId: line.product_id,
        name: product.size ? `${product.name} ${product.size}` : product.name,
        quantity: line.quantity,
        priceKobo: price,
        available: price !== null,
      });
    }
    if (items.length === 0) return { items, estimate: null };
    const totalKobo = items.reduce((sum, i) => sum + (i.priceKobo ?? 0) * i.quantity, 0);
    const points = Math.floor((totalKobo * MERCHANT_POINTS_DEFAULT_BPS) / 10_000 / POINT_VALUE_KOBO);
    return { items, estimate: { totalKobo, points } };
  }

  // Sets how many of a product are on the list; 0 takes it off.
  async setQuantity(client: PoolClient, customerId: string, productId: string, body: Record<string, unknown>): Promise<ShoppingList> {
    const quantity = body.quantity;
    if (!Number.isSafeInteger(quantity) || (quantity as number) < 0 || (quantity as number) > MAX_QUANTITY) {
      throw failure(400, 'invalid_quantity', `Give a quantity from 0 to ${MAX_QUANTITY}`);
    }
    if (!UUID.test(productId) || !(await this.deps.products.sellable(client, productId))) {
      throw failure(404, 'not_found', 'No such product');
    }
    await client.query(
      `INSERT INTO orders.shopping_lists (customer_user_id) VALUES ($1)
       ON CONFLICT (customer_user_id) WHERE archived_at IS NULL DO NOTHING`,
      [customerId],
    );
    const list = (
      await client.query<{ id: string }>(
        'SELECT id FROM orders.shopping_lists WHERE customer_user_id = $1 AND archived_at IS NULL FOR UPDATE',
        [customerId],
      )
    ).rows[0];
    if (quantity === 0) {
      await client.query('DELETE FROM orders.shopping_list_lines WHERE list_id = $1 AND product_id = $2', [list.id, productId]);
    } else {
      await client.query(
        `INSERT INTO orders.shopping_list_lines (list_id, product_id, quantity) VALUES ($1, $2, $3)
         ON CONFLICT (list_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [list.id, productId, quantity],
      );
    }
    await client.query('UPDATE orders.shopping_lists SET updated_at = now() WHERE id = $1', [list.id]);
    await publishEvent(client, {
      schema: 'orders',
      aggregateType: 'shopping_list',
      aggregateId: list.id,
      eventType: 'shopping_list.changed',
      payload: { listId: list.id, productId, quantity },
    });
    return this.view(client, customerId);
  }
}
