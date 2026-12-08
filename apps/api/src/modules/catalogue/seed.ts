import type { PoolClient } from 'pg';
import { parseSize, slug, validGtin } from './packs.js';

// The catalogue team's seed: categories, the products on the starter lists, and the starter list
// for each shop type (up to 200 products), each product named by its barcode, or by its name
// when it has none. Loading is safe to repeat: what exists is left as it is.
export interface CatalogueSeed {
  categories: { name: string; parent?: string }[];
  products: { gtin: string | null; brand: string | null; name: string; size: string; category: string }[];
  starterLists: Partial<Record<'provisions' | 'pharmacy' | 'bukka' | 'beauty' | 'other', string[]>>;
}

export async function loadCatalogueSeed(
  client: PoolClient,
  seed: CatalogueSeed,
): Promise<{ categories: number; products: number; listItems: number }> {
  const counts = { categories: 0, products: 0, listItems: 0 };
  const categoryId = async (name: string, parent?: string): Promise<string> => {
    const parentId = parent ? await categoryId(parent) : null;
    const made = await client.query(
      `INSERT INTO catalogue.categories (name, slug, parent_id) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING`,
      [name, slug(name), parentId],
    );
    counts.categories += made.rowCount ?? 0;
    return (await client.query<{ id: string }>('SELECT id FROM catalogue.categories WHERE slug = $1', [slug(name)])).rows[0].id;
  };
  for (const category of seed.categories) await categoryId(category.name, category.parent);

  const ids = new Map<string, string>();
  for (const product of seed.products) {
    if (product.gtin !== null && !validGtin(product.gtin)) throw new Error(`Seed barcode ${product.gtin} is not a GTIN`);
    const pack = parseSize(product.size);
    if (!pack) throw new Error(`Seed size "${product.size}" for ${product.name} is not a size`);
    const existing = await client.query<{ id: string }>(
      product.gtin !== null
        ? `SELECT id FROM catalogue.products WHERE gtin = $1`
        : `SELECT id FROM catalogue.products WHERE gtin IS NULL AND lower(name) = lower($1) AND status = 'active'`,
      [product.gtin ?? product.name],
    );
    let id = existing.rows[0]?.id;
    if (!id) {
      let brandId: string | null = null;
      if (product.brand) {
        brandId = (
          await client.query<{ id: string }>(
            `INSERT INTO catalogue.brands (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
            [product.brand],
          )
        ).rows[0].id;
      }
      id = (
        await client.query<{ id: string }>(
          `INSERT INTO catalogue.products (gtin, chappi_code, brand_id, category_id, name, size_value, size_unit, status, source)
           VALUES ($1, CASE WHEN $1::text IS NULL THEN catalogue.next_chappi_code() END, $2, $3, $4, $5, $6, 'active', 'ops')
           RETURNING id`,
          [product.gtin, brandId, await categoryId(product.category), product.name, pack.value, pack.unit],
        )
      ).rows[0].id;
      counts.products++;
    }
    ids.set(product.gtin ?? product.name, id);
  }

  for (const [shopType, entries] of Object.entries(seed.starterLists)) {
    const list = await client.query<{ id: string }>(
      `INSERT INTO catalogue.starter_lists (shop_type) VALUES ($1)
       ON CONFLICT (shop_type) DO UPDATE SET shop_type = EXCLUDED.shop_type RETURNING id`,
      [shopType],
    );
    const listId = list.rows[0].id;
    const productIds = (entries ?? []).map((key) => {
      const id = ids.get(key);
      if (!id) throw new Error(`Starter list ${shopType} names ${key}, which is not in the seed's products`);
      return id;
    });
    await client.query('DELETE FROM catalogue.starter_list_items WHERE starter_list_id = $1', [listId]);
    for (const [i, productId] of productIds.entries()) {
      await client.query(
        'INSERT INTO catalogue.starter_list_items (starter_list_id, product_id, position) VALUES ($1, $2, $3)',
        [listId, productId, i + 1],
      );
      counts.listItems++;
    }
  }
  return counts;
}
