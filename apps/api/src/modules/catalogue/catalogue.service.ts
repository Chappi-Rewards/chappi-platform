import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CATALOGUE_REVIEW_HOURS } from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { BarcodeRegistry } from './gs1.js';
import { PostgresSearch, type SearchIndex } from './search.js';
import { parseSize, sizeText, slug, validGtin } from './packs.js';

export interface Product {
  id: string;
  gtin: string | null;
  brand: string;
  name: string;
  size: string;
  category: string;
  photoUrl: string | null;
  status: 'live' | 'in_review';
}

export interface Submission {
  product: Product;
  submittedBy: string;
  storeName: string;
  submittedAt: string;
  decision: 'waiting' | 'approved' | 'merged' | 'rejected';
  reason: string | null;
  mergedInto: string | null;
  overdue: boolean;
  possibleDuplicates: Product[];
}

// Store names belong to Offers and stock (T06); until it is wired, names are blank.
export interface StoreDirectory {
  nameOf(storeId: string): Promise<string | null>;
}

export interface CatalogueDependencies {
  pool: Pool;
  registry: BarcodeRegistry;
  stores: StoreDirectory;
  // Text search; PostgresSearch when not given.
  search?: SearchIndex;
}

type Db = Pool | PoolClient;

const failure = (status: number, error: string, message: string) => new HttpException({ error, message }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNCATEGORISED = 'uncategorised';
const DUPLICATE_SIMILARITY = 0.45;

const PRODUCT_COLUMNS = `p.id, p.gtin, p.name, p.size_value, p.size_unit, p.status,
  coalesce(b.name, '') AS brand, c.name AS category,
  (SELECT url FROM catalogue.product_images i WHERE i.product_id = p.id ORDER BY position, created_at LIMIT 1) AS photo_url,
  (SELECT proposed_size FROM catalogue.product_submissions s WHERE s.product_id = p.id ORDER BY created_at LIMIT 1) AS proposed_size`;
const PRODUCT_FROM = `catalogue.products p
  LEFT JOIN catalogue.brands b ON b.id = p.brand_id
  JOIN catalogue.categories c ON c.id = p.category_id`;

interface ProductRow {
  id: string;
  gtin: string | null;
  name: string;
  size_value: string | null;
  size_unit: string | null;
  status: string;
  brand: string;
  category: string;
  photo_url: string | null;
  proposed_size: string | null;
}

const toProduct = (row: ProductRow): Product => ({
  id: row.id,
  gtin: row.gtin,
  brand: row.brand,
  name: row.name,
  // A size the catalogue could not read stays as the store wrote it until review.
  size: sizeText(row.size_value, row.size_unit) || row.proposed_size || '',
  category: row.category,
  photoUrl: row.photo_url,
  status: row.status === 'active' ? 'live' : 'in_review',
});

const product = (db: Db, id: string) =>
  db.query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM} WHERE p.id = $1`, [id]).then((r) => r.rows[0]);

// Layer 1, the master catalogue: one record per product (model rule 1). Stores never create
// products; what they scan or photograph that is missing waits for the catalogue team.
export class CatalogueService {
  private readonly index: SearchIndex;

  constructor(private readonly deps: CatalogueDependencies) {
    this.index = deps.search ?? new PostgresSearch(deps.pool);
  }

  private async categoryId(db: Db, name: string): Promise<string> {
    const key = slug(name) || UNCATEGORISED;
    await db.query(`INSERT INTO catalogue.categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING`, [
      name.trim(),
      key,
    ]);
    return (await db.query<{ id: string }>('SELECT id FROM catalogue.categories WHERE slug = $1', [key])).rows[0].id;
  }

  private async brandId(db: Db, name: string): Promise<string> {
    const found = await db.query<{ id: string }>('SELECT id FROM catalogue.brands WHERE lower(name) = lower($1)', [name.trim()]);
    if (found.rows[0]) return found.rows[0].id;
    const created = await db.query<{ id: string }>(
      `INSERT INTO catalogue.brands (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [name.trim()],
    );
    return created.rows[0].id;
  }

  private announce(client: PoolClient, productId: string, eventType: string, payload: Record<string, unknown>) {
    return publishEvent(client, {
      schema: 'catalogue',
      aggregateType: 'product',
      aggregateId: productId,
      eventType,
      payload: { productId, ...payload },
    });
  }

  // One product as the apps see it.
  async view(db: Db, productId: string): Promise<Product> {
    return toProduct(await product(db, productId));
  }

  // A product a store can sell: live, or in review after the store submitted it. Null otherwise.
  async sellable(db: Db, productId: string): Promise<Product | null> {
    if (!UUID.test(productId)) return null;
    const row = await product(db, productId);
    return row && (row.status === 'active' || row.status === 'pending') ? toProduct(row) : null;
  }

  // Lookup by barcode: the catalogue first, then the GS1 registry. A barcode GS1 knows and the
  // catalogue does not becomes a pending product in the review queue. Text search finds live
  // and pending products by name or brand.
  async search(
    caller: { id: string },
    storeId: string | null,
    query: { barcode?: string; q?: string; limit?: number },
  ): Promise<{ items: Product[] }> {
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    if (query.barcode !== undefined) {
      if (!validGtin(query.barcode)) throw failure(400, 'invalid_barcode', 'Not a GTIN');
      const known = await this.byBarcode(this.deps.pool, query.barcode);
      if (known) return { items: [known] };
      const registered = await this.deps.registry.lookup(query.barcode);
      if (!registered) return { items: [] };
      return { items: [await this.fromRegistry(caller.id, storeId, registered)] };
    }
    const words = (query.q ?? '').trim();
    if (!words) return { items: [] };
    const ids = await this.index.search(words.slice(0, 100), limit);
    const items: Product[] = [];
    for (const id of ids) {
      const found = await product(this.deps.pool, id);
      if (found && (found.status === 'active' || found.status === 'pending')) items.push(toProduct(found));
    }
    return { items };
  }

  private async byBarcode(db: Db, gtin: string): Promise<Product | null> {
    const found = await db.query<{ id: string; status: string; merged_into: string | null }>(
      `SELECT id, status, merged_into FROM catalogue.products WHERE gtin = $1`,
      [gtin],
    );
    const row = found.rows[0];
    if (!row || row.status === 'rejected' || row.status === 'retired') return null;
    const id = row.status === 'merged' ? (row.merged_into as string) : row.id;
    return toProduct(await product(db, id));
  }

  private async fromRegistry(
    userId: string,
    storeId: string | null,
    registered: { gtin: string; brand: string; name: string; size: string | null },
  ): Promise<Product> {
    const client = await this.deps.pool.connect();
    try {
      await client.query('BEGIN');
      const size = registered.size ? parseSize(registered.size) : null;
      const created = await client.query<{ id: string }>(
        `INSERT INTO catalogue.products (gtin, brand_id, category_id, name, size_value, size_unit, status, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending', 'gs1')
         ON CONFLICT (gtin) DO NOTHING RETURNING id`,
        [
          registered.gtin,
          await this.brandId(client, registered.brand),
          await this.categoryId(client, UNCATEGORISED),
          registered.name,
          size?.value ?? null,
          size?.unit ?? null,
        ],
      );
      const id = created.rows[0]?.id;
      if (id) {
        await client.query(
          `INSERT INTO catalogue.product_submissions
             (submitted_by, store_id, gtin, proposed_name, proposed_brand, proposed_size, proposed_category, product_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [userId, storeId, registered.gtin, registered.name, registered.brand, registered.size, null, id],
        );
        await this.announce(client, id, 'product.created', { status: 'pending', source: 'gs1' });
      }
      await client.query('COMMIT');
      return (await this.byBarcode(this.deps.pool, registered.gtin)) as Product;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  // A store adds a product the catalogue lacks; it waits for review (live within 24 hours).
  async submit(
    client: PoolClient,
    caller: { id: string },
    storeId: string | null,
    input: Record<string, unknown>,
  ): Promise<Product> {
    if (!storeId) throw failure(403, 'no_store', 'Only a store can add a product');
    const { clientSubmissionId, brand, name, size, category } = input;
    const gtin = input.gtin ?? null;
    const photoUrl = input.photoUrl ?? null;
    if (typeof clientSubmissionId !== 'string' || clientSubmissionId.length < 8 || clientSubmissionId.length > 64) {
      throw failure(400, 'invalid_product', 'Give a submission ID of 8 to 64 characters');
    }
    const earlier = await client.query<{ product_id: string }>(
      'SELECT product_id FROM catalogue.product_submissions WHERE store_id = $1 AND client_submission_id = $2',
      [storeId, clientSubmissionId],
    );
    if (earlier.rows[0]) return toProduct(await product(client, earlier.rows[0].product_id));
    for (const [field, value, min] of [['brand', brand, 1], ['name', name, 2], ['category', category, 2]] as const) {
      if (typeof value !== 'string' || value.trim().length < min || value.length > 120) {
        throw failure(400, 'invalid_product', `Give the ${field}`);
      }
    }
    if (typeof size !== 'string' || !size.trim() || size.length > 40) {
      throw failure(400, 'invalid_size', 'Give the size as printed, such as 330 ml or 1 kg');
    }
    const pack = parseSize(size);
    if (gtin !== null && (typeof gtin !== 'string' || !validGtin(gtin))) {
      throw failure(400, 'invalid_barcode', 'Not a GTIN');
    }
    if (photoUrl !== null && (typeof photoUrl !== 'string' || !/^https:\/\//.test(photoUrl))) {
      throw failure(400, 'invalid_photo', 'The photo is an https link from the photo upload');
    }
    if (gtin !== null) {
      const known = await this.byBarcode(client, gtin as string);
      if (known) throw failure(409, 'already_in_catalogue', 'This barcode is already in the catalogue');
    }
    const created = await client.query<{ id: string }>(
      `INSERT INTO catalogue.products (gtin, chappi_code, category_id, name, size_value, size_unit, status, source)
       VALUES ($1, CASE WHEN $1::text IS NULL THEN catalogue.next_chappi_code() END, $2, $3, $4, $5, 'pending', $6)
       RETURNING id`,
      [
        gtin,
        await this.categoryId(client, UNCATEGORISED),
        (name as string).trim(),
        pack?.value ?? null,
        pack?.unit ?? null,
        gtin === null ? 'merchant_photo' : 'merchant_scan',
      ],
    );
    const id = created.rows[0].id;
    if (photoUrl) {
      await client.query(`INSERT INTO catalogue.product_images (product_id, url, kind) VALUES ($1, $2, 'merchant')`, [id, photoUrl]);
    }
    await client.query(
      `INSERT INTO catalogue.product_submissions
         (submitted_by, store_id, gtin, photo_url, proposed_name, proposed_brand, proposed_size, proposed_category,
          client_submission_id, product_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [caller.id, storeId, gtin, photoUrl, (name as string).trim(), (brand as string).trim(), (size as string).trim(),
        (category as string).trim(), clientSubmissionId, id],
    );
    await this.announce(client, id, 'product.created', { status: 'pending', source: 'store' });
    const view = toProduct(await product(client, id));
    // Until review the proposed brand and category are what the store said.
    return { ...view, brand: (brand as string).trim(), category: (category as string).trim() };
  }

  // Live products that look like this one: similar name, same brand or size.
  async duplicates(db: Db, productId: string): Promise<Product[]> {
    const found = await db.query<ProductRow>(
      `WITH me AS (
         SELECT p.id, lower(p.name) AS name, p.size_value, p.size_unit,
                lower(coalesce(b.name, s.proposed_brand, '')) AS brand
         FROM catalogue.products p
         LEFT JOIN catalogue.brands b ON b.id = p.brand_id
         LEFT JOIN catalogue.product_submissions s ON s.product_id = p.id
         WHERE p.id = $1 LIMIT 1)
       SELECT ${PRODUCT_COLUMNS} FROM ${PRODUCT_FROM}, me
       WHERE p.status = 'active' AND p.id <> me.id
         AND extensions.similarity(lower(p.name), me.name)
             + CASE WHEN lower(coalesce(b.name, '')) = me.brand AND me.brand <> '' THEN 0.2 ELSE 0 END
             + CASE WHEN p.size_value = me.size_value AND p.size_unit = me.size_unit THEN 0.1 ELSE 0 END
             >= $2
       ORDER BY extensions.similarity(lower(p.name), me.name) DESC LIMIT 5`,
      [productId, DUPLICATE_SIMILARITY],
    );
    return found.rows.map(toProduct);
  }

  // Waiting products, oldest first; those past CATALOGUE_REVIEW_HOURS are overdue.
  async queue(now: Date = new Date()): Promise<{ items: Submission[] }> {
    const rows = await this.deps.pool.query<{
      product_id: string;
      submitted_by: string;
      store_id: string | null;
      created_at: Date;
      proposed_brand: string | null;
      proposed_category: string | null;
    }>(
      `SELECT product_id, submitted_by, store_id, created_at, proposed_brand, proposed_category
       FROM catalogue.product_submissions WHERE status = 'pending' AND product_id IS NOT NULL
       ORDER BY created_at, id`,
    );
    const items: Submission[] = [];
    for (const row of rows.rows) {
      const view = toProduct(await product(this.deps.pool, row.product_id));
      items.push({
        product: {
          ...view,
          brand: view.brand || row.proposed_brand || '',
          category: row.proposed_category ?? view.category,
        },
        submittedBy: row.submitted_by,
        storeName: row.store_id ? ((await this.deps.stores.nameOf(row.store_id)) ?? '') : '',
        submittedAt: row.created_at.toISOString(),
        decision: 'waiting',
        reason: null,
        mergedInto: null,
        overdue: now.getTime() - row.created_at.getTime() > CATALOGUE_REVIEW_HOURS * 3_600_000,
        possibleDuplicates: await this.duplicates(this.deps.pool, row.product_id),
      });
    }
    return { items };
  }

  private async waiting(client: PoolClient, productId: string) {
    if (!UUID.test(productId)) throw failure(404, 'not_found', 'No such product in review');
    const found = await client.query<{
      id: string;
      proposed_brand: string | null;
      proposed_category: string | null;
      status: string;
    }>(
      `SELECT id, proposed_brand, proposed_category, status FROM catalogue.product_submissions
       WHERE product_id = $1 ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [productId],
    );
    const row = found.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such product in review');
    if (row.status !== 'pending') throw failure(409, 'already_reviewed', 'This product was already reviewed');
    return row;
  }

  // Puts the product live under the brand and category the store proposed, or merges it into an
  // existing live product.
  async approve(client: PoolClient, reviewerId: string, productId: string, mergeInto?: unknown): Promise<Product> {
    const submission = await this.waiting(client, productId);
    if (mergeInto !== undefined && mergeInto !== null) {
      if (typeof mergeInto !== 'string') throw failure(400, 'invalid_merge', 'Merge into a live catalogue product');
      await this.merge(client, productId, mergeInto);
      await client.query(
        `UPDATE catalogue.product_submissions SET status = 'merged', resolved_product_id = $2, reviewed_by = $3, reviewed_at = now()
         WHERE id = $1`,
        [submission.id, mergeInto, reviewerId],
      );
      return toProduct(await product(client, mergeInto));
    }
    const current = await client.query<{ brand_id: string | null }>('SELECT brand_id FROM catalogue.products WHERE id = $1', [
      productId,
    ]);
    const brandId = current.rows[0].brand_id ?? (submission.proposed_brand ? await this.brandId(client, submission.proposed_brand) : null);
    const categoryId = await this.categoryId(client, submission.proposed_category ?? UNCATEGORISED);
    await client.query(`UPDATE catalogue.products SET status = 'active', brand_id = $2, category_id = $3 WHERE id = $1`, [
      productId,
      brandId,
      categoryId,
    ]);
    await client.query(`UPDATE catalogue.product_images SET approved = true WHERE product_id = $1`, [productId]);
    await client.query(
      `UPDATE catalogue.product_submissions SET status = 'approved', resolved_product_id = $2, reviewed_by = $3, reviewed_at = now()
       WHERE id = $1`,
      [submission.id, productId, reviewerId],
    );
    await this.announce(client, productId, 'product.updated', { status: 'active' });
    return toProduct(await product(client, productId));
  }

  async reject(client: PoolClient, reviewerId: string, productId: string, reason: unknown): Promise<Submission> {
    const submission = await this.waiting(client, productId);
    if (typeof reason !== 'string' || !reason.trim()) throw failure(400, 'note_required', 'Tell the store why');
    await client.query(`UPDATE catalogue.products SET status = 'rejected' WHERE id = $1`, [productId]);
    const saved = await client.query<{ submitted_by: string; store_id: string | null; created_at: Date }>(
      `UPDATE catalogue.product_submissions SET status = 'rejected', reason = $2, reviewed_by = $3, reviewed_at = now()
       WHERE id = $1 RETURNING submitted_by, store_id, created_at`,
      [submission.id, reason.trim(), reviewerId],
    );
    await this.announce(client, productId, 'product.updated', { status: 'rejected' });
    const row = saved.rows[0];
    const view = toProduct(await product(client, productId));
    return {
      product: { ...view, brand: view.brand || submission.proposed_brand || '' },
      submittedBy: row.submitted_by,
      storeName: row.store_id ? ((await this.deps.stores.nameOf(row.store_id)) ?? '') : '',
      submittedAt: row.created_at.toISOString(),
      decision: 'rejected',
      reason: reason.trim(),
      mergedInto: null,
      overdue: false,
      possibleDuplicates: [],
    };
  }

  // Folds one product into another: every catalogue reference moves to the product kept, and
  // product.merged tells the other modules to move theirs (offers, sale lines, campaigns).
  async merge(client: PoolClient, fromId: string, intoId: string): Promise<void> {
    if (!UUID.test(intoId) || fromId === intoId) throw failure(400, 'invalid_merge', 'Merge into a live catalogue product');
    const into = await client.query('SELECT 1 FROM catalogue.products WHERE id = $1 AND status = $2 FOR UPDATE', [intoId, 'active']);
    if (!into.rowCount) throw failure(400, 'invalid_merge', 'Merge into a live catalogue product');
    const from = await client.query(
      `SELECT 1 FROM catalogue.products WHERE id = $1 AND status IN ('active', 'pending') FOR UPDATE`,
      [fromId],
    );
    if (!from.rowCount) throw failure(404, 'not_found', 'No such product to merge');
    await client.query(`UPDATE catalogue.product_images SET product_id = $2 WHERE product_id = $1`, [fromId, intoId]);
    await client.query(
      `UPDATE catalogue.synonyms s SET product_id = $2 WHERE product_id = $1
       AND NOT EXISTS (SELECT 1 FROM catalogue.synonyms t WHERE t.product_id = $2 AND t.term = s.term AND t.language = s.language)`,
      [fromId, intoId],
    );
    await client.query(`DELETE FROM catalogue.synonyms WHERE product_id = $1`, [fromId]);
    await client.query(
      `UPDATE catalogue.starter_list_items i SET product_id = $2 WHERE product_id = $1
       AND NOT EXISTS (SELECT 1 FROM catalogue.starter_list_items j WHERE j.starter_list_id = i.starter_list_id AND j.product_id = $2)`,
      [fromId, intoId],
    );
    await client.query(`DELETE FROM catalogue.starter_list_items WHERE product_id = $1`, [fromId]);
    // One approved claim per product: if both had one, the kept product's claim stands.
    await client.query(
      `UPDATE catalogue.brand_claims SET status = 'rejected' WHERE product_id = $1 AND status = 'approved'
       AND EXISTS (SELECT 1 FROM catalogue.brand_claims c WHERE c.product_id = $2 AND c.status = 'approved')`,
      [fromId, intoId],
    );
    await client.query(`UPDATE catalogue.brand_claims SET product_id = $2 WHERE product_id = $1`, [fromId, intoId]);
    await client.query(`UPDATE catalogue.product_submissions SET resolved_product_id = $2 WHERE resolved_product_id = $1`, [fromId, intoId]);
    // The merged record keeps its barcode, so a scan of it still finds the product kept.
    await client.query(`UPDATE catalogue.products SET status = 'merged', merged_into = $2 WHERE id = $1`, [fromId, intoId]);
    await this.announce(client, fromId, 'product.merged', { mergedInto: intoId });
  }

  // Publishes catalogue.review_overdue once for each product waiting past the review time.
  async alertOverdue(client: PoolClient, now: Date = new Date()): Promise<number> {
    const due = await client.query<{ id: string; product_id: string; created_at: Date }>(
      `UPDATE catalogue.product_submissions SET alerted_at = $1::timestamptz
       WHERE status = 'pending' AND alerted_at IS NULL AND product_id IS NOT NULL
         AND created_at <= $1::timestamptz - make_interval(hours => $2)
       RETURNING id, product_id, created_at`,
      [now, CATALOGUE_REVIEW_HOURS],
    );
    for (const row of due.rows) {
      await this.announce(client, row.product_id, 'catalogue.review_overdue', {
        submittedAt: row.created_at.toISOString(),
      });
    }
    return due.rowCount ?? 0;
  }
}
