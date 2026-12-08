import type { Pool, PoolClient } from 'pg';
import type { EventRecord, Subscriber } from '../../events.js';
import { sizeText } from './packs.js';

// What the search index holds for a product. Synonyms are the product's own and its category's,
// in every language the catalogue keeps (English, Pidgin, Yoruba, Hausa, Igbo).
export interface SearchDocument {
  id: string;
  name: string;
  brand: string;
  category: string;
  size: string;
  gtin: string | null;
  synonyms: string[];
  live: boolean;
}

// Where product search runs. PostgreSQL by default; OpenSearch when its address is set
// (src/adapters.ts). Both find a product by name, brand or synonym.
export interface SearchIndex {
  search(words: string, limit: number): Promise<string[]>;
  upsert(docs: SearchDocument[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

// Search straight from the catalogue tables; nothing to keep in step.
export class PostgresSearch implements SearchIndex {
  constructor(private readonly pool: Pool) {}

  async search(words: string, limit: number): Promise<string[]> {
    const term = words.trim().toLowerCase().replace(/[%_\\]/g, '');
    if (!term) return [];
    const found = await this.pool.query<{ id: string }>(
      `SELECT p.id FROM catalogue.products p
       LEFT JOIN catalogue.brands b ON b.id = p.brand_id
       WHERE p.status IN ('active', 'pending')
         AND (lower(p.name) LIKE '%' || $1 || '%'
           OR lower(coalesce(b.name, '')) LIKE '%' || $1 || '%'
           OR EXISTS (SELECT 1 FROM catalogue.synonyms s
                      WHERE lower(s.term) = $1 AND (s.product_id = p.id OR s.category_id = p.category_id)))
       ORDER BY p.status = 'active' DESC, lower(p.name) = $1 DESC, p.name
       LIMIT $2`,
      [term, limit],
    );
    return found.rows.map((row) => row.id);
  }

  async upsert(): Promise<void> {}

  async remove(): Promise<void> {}
}

export interface OpenSearchSettings {
  url: string;
  index: string;
  username?: string;
  password?: string;
}

const MAPPING = {
  settings: { analysis: { analyzer: { folded: { type: 'custom', tokenizer: 'standard', filter: ['lowercase', 'asciifolding'] } } } },
  mappings: {
    properties: {
      name: { type: 'text', analyzer: 'folded' },
      brand: { type: 'text', analyzer: 'folded' },
      category: { type: 'text', analyzer: 'folded' },
      synonyms: { type: 'text', analyzer: 'folded' },
      size: { type: 'keyword' },
      gtin: { type: 'keyword' },
      live: { type: 'boolean' },
    },
  },
};

// OpenSearch over its REST API, so no client library is needed.
export class OpenSearchIndex implements SearchIndex {
  private ready = false;

  constructor(
    private readonly settings: OpenSearchSettings,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call(path: string, init: { method: string; body?: string; ndjson?: boolean }): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': init.ndjson ? 'application/x-ndjson' : 'application/json',
    };
    if (this.settings.username) {
      headers.Authorization = `Basic ${Buffer.from(`${this.settings.username}:${this.settings.password ?? ''}`).toString('base64')}`;
    }
    return this.fetchFn(`${this.settings.url.replace(/\/+$/, '')}${path}`, { method: init.method, headers, body: init.body });
  }

  private async ok(response: Response): Promise<Record<string, unknown>> {
    if (!response.ok) throw new Error(`opensearch answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return (await response.json()) as Record<string, unknown>;
  }

  private async ensure(): Promise<void> {
    if (this.ready) return;
    const exists = await this.call(`/${this.settings.index}`, { method: 'HEAD' });
    if (exists.status === 404) await this.ok(await this.call(`/${this.settings.index}`, { method: 'PUT', body: JSON.stringify(MAPPING) }));
    this.ready = true;
  }

  private async bulk(lines: object[]): Promise<void> {
    if (lines.length === 0) return;
    await this.ensure();
    const answer = await this.ok(
      await this.call('/_bulk', { method: 'POST', ndjson: true, body: `${lines.map((l) => JSON.stringify(l)).join('\n')}\n` }),
    );
    if (answer.errors) {
      const items = (answer.items ?? []) as Record<string, { error?: { reason?: string } }>[];
      const reason = items.map((item) => Object.values(item)[0]?.error?.reason).find(Boolean);
      throw new Error(`opensearch refused part of a bulk request: ${reason ?? 'unknown'}`);
    }
  }

  async upsert(docs: SearchDocument[]): Promise<void> {
    await this.bulk(docs.flatMap(({ id, ...doc }) => [{ index: { _index: this.settings.index, _id: id } }, doc]));
  }

  async remove(ids: string[]): Promise<void> {
    await this.bulk(ids.map((id) => ({ delete: { _index: this.settings.index, _id: id } })));
  }

  async search(words: string, limit: number): Promise<string[]> {
    const answer = await this.ok(
      await this.call(`/${this.settings.index}/_search`, {
        method: 'POST',
        body: JSON.stringify({
          size: limit,
          _source: false,
          query: {
            multi_match: {
              query: words,
              fields: ['name^3', 'synonyms^3', 'brand^2', 'category'],
              fuzziness: 'AUTO',
            },
          },
          sort: [{ live: 'desc' }, '_score'],
        }),
      }),
    );
    const hits = ((answer.hits as { hits?: { _id: string }[] } | undefined)?.hits ?? []);
    return hits.map((hit) => hit._id);
  }
}

// The catalogue's own event subscriber: every product event, and a synonym change, queues the
// product (or every product) for the search index. It only writes the queue, as the relay
// requires; the indexer reaches the index.
export const SEARCH_SUBSCRIBER = 'catalogue.search';

export const searchSubscriber: Subscriber = {
  name: SEARCH_SUBSCRIBER,
  async handle(event: EventRecord, client: PoolClient): Promise<void> {
    const productEvent = event.event_type.startsWith('product.');
    if (!productEvent && event.event_type !== 'catalogue.synonyms_changed') return;
    await client.query(
      'INSERT INTO catalogue.search_queue (product_id, event_id) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING',
      [productEvent ? event.aggregate_id : null, event.id],
    );
  },
};

const DOCUMENTS = `
  SELECT p.id, p.name, coalesce(b.name, '') AS brand, c.name AS category, p.size_value, p.size_unit, p.gtin,
         p.status IN ('active', 'pending') AS searchable, p.status = 'active' AS live,
         coalesce((SELECT array_agg(DISTINCT s.term ORDER BY s.term) FROM catalogue.synonyms s
                   WHERE s.product_id = p.id OR s.category_id = p.category_id), '{}') AS synonyms
  FROM catalogue.products p
  LEFT JOIN catalogue.brands b ON b.id = p.brand_id
  JOIN catalogue.categories c ON c.id = p.category_id`;

interface DocumentRow {
  id: string;
  name: string;
  brand: string;
  category: string;
  size_value: string | null;
  size_unit: string | null;
  gtin: string | null;
  searchable: boolean;
  live: boolean;
  synonyms: string[];
}

const toDocument = (row: DocumentRow): SearchDocument => ({
  id: row.id,
  name: row.name,
  brand: row.brand,
  category: row.category,
  size: sizeText(row.size_value, row.size_unit),
  gtin: row.gtin,
  synonyms: row.synonyms,
  live: row.live,
});

// Sends queued products to the index: live and pending ones are written, the rest removed.
export class SearchIndexer {
  constructor(
    private readonly pool: Pool,
    private readonly index: SearchIndex,
  ) {}

  private async send(db: Pool | PoolClient, ids: string[] | null): Promise<void> {
    const rows = await db.query<DocumentRow>(ids ? `${DOCUMENTS} WHERE p.id = ANY($1::uuid[])` : DOCUMENTS, ids ? [ids] : []);
    await this.index.upsert(rows.rows.filter((row) => row.searchable).map(toDocument));
    await this.index.remove(rows.rows.filter((row) => !row.searchable).map((row) => row.id));
  }

  // Everything, as for a new index; the queue is then clear.
  async rebuild(): Promise<void> {
    await this.send(this.pool, null);
    await this.pool.query('DELETE FROM catalogue.search_queue');
  }

  // Empties up to 500 queued requests; returns how many it handled.
  async indexOnce(): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const queued = await client.query<{ id: string; product_id: string | null }>(
        `SELECT id, product_id FROM catalogue.search_queue ORDER BY queued_at, id LIMIT 500 FOR UPDATE SKIP LOCKED`,
      );
      if (queued.rows.length) {
        const everything = queued.rows.some((row) => row.product_id === null);
        await this.send(client, everything ? null : [...new Set(queued.rows.map((row) => row.product_id as string))]);
        await client.query('DELETE FROM catalogue.search_queue WHERE id = ANY($1::uuid[])', [queued.rows.map((row) => row.id)]);
      }
      await client.query('COMMIT');
      return queued.rows.length;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
