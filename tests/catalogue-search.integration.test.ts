import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  catalogue,
  loadCatalogueSeed,
  NoRegistry,
  PostgresSearch,
  SEARCH_SUBSCRIBER,
  SearchIndexer,
  searchSubscriber,
  type SearchDocument,
  type SearchIndex,
} from '../apps/api/src/modules/catalogue/index.js';
import { ledger } from '../apps/api/src/modules/ledger/index.js';
import { registerSubscriber, relayOnce } from '../apps/api/src/events.js';

const enabled = process.env.API_INTEGRATION_TESTS === '1';

function newGtin(): string {
  const body = `2${String(Math.floor(Math.random() * 1e11)).padStart(11, '0')}`;
  const sum = [...body]
    .reverse()
    .reduce((t, d, i) => t + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

// An index held in memory, to watch what the indexer sends.
class MemoryIndex implements SearchIndex {
  readonly docs = new Map<string, SearchDocument>();
  async upsert(docs: SearchDocument[]) {
    for (const doc of docs) this.docs.set(doc.id, doc);
  }
  async remove(ids: string[]) {
    for (const id of ids) this.docs.delete(id);
  }
  async search(): Promise<string[]> {
    return [];
  }
}

describe.skipIf(!enabled)('catalogue search', () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const products = catalogue({
    pool,
    registry: new NoRegistry(),
    stores: { nameOf: async () => null },
    storeOf: async () => null,
    brandsOf: async () => [],
    ledger: ledger(),
    search: new PostgresSearch(pool),
  });
  const tag = randomUUID().slice(0, 6);
  const malt = newGtin();
  const oil = newGtin();

  const inTransaction = async <T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  const find = async (q: string) =>
    (
      await products.service.search({ id: randomUUID() }, null, { q })
    ).items.map((p) => p.name);

  afterAll(async () => {
    await pool.end();
  });

  it('finds products by name, brand, or a synonym for the product or its category', async () => {
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [
          { name: `Soft drinks ${tag}` },
          { name: `Cooking oil ${tag}` },
        ],
        products: [
          {
            gtin: malt,
            brand: `Maltina ${tag}`,
            name: `Maltina Classic ${tag}`,
            size: '33cl',
            category: `Soft drinks ${tag}`,
          },
          {
            gtin: oil,
            brand: `Kings ${tag}`,
            name: `Kings Vegetable Oil ${tag}`,
            size: '1 l',
            category: `Cooking oil ${tag}`,
          },
        ],
        starterLists: {},
        synonyms: [
          {
            term: `minerals${tag}`,
            language: 'pcm',
            category: `Soft drinks ${tag}`,
          },
          { term: `mai${tag}`, language: 'ha', product: oil },
        ],
      }),
    );
    expect(await find(`Maltina Classic ${tag}`)).toEqual([
      `Maltina Classic ${tag}`,
    ]);
    expect(await find(`kings ${tag}`)).toEqual([`Kings Vegetable Oil ${tag}`]);
    expect(await find(`minerals${tag}`)).toEqual([`Maltina Classic ${tag}`]);
    expect(await find(`MAI${tag}`)).toEqual([`Kings Vegetable Oil ${tag}`]);
    expect(await find(`nothing-like-this-${tag}`)).toEqual([]);
    expect(await find('   ')).toEqual([]);
    // A synonym loaded twice is kept once.
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [],
        products: [],
        starterLists: {},
        synonyms: [{ term: `mai${tag}`, language: 'ha', product: oil }],
      }),
    );
    const count = await pool.query(
      `SELECT count(*)::int AS n FROM catalogue.synonyms WHERE term = $1`,
      [`mai${tag}`],
    );
    expect(count.rows[0].n).toBe(1);
    await expect(
      inTransaction((c) =>
        loadCatalogueSeed(c, {
          categories: [],
          products: [],
          starterLists: {},
          synonyms: [{ term: 'x', language: 'en', product: '00000000' }],
        }),
      ),
    ).rejects.toThrow('not in the catalogue');
  });

  it('answers a search well inside the one-second target', async () => {
    const started = performance.now();
    await find(`minerals${tag}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('feeds every product change and synonym change to the search index, in order, once', async () => {
    const index = new MemoryIndex();
    const indexer = new SearchIndexer(pool, index);
    await registerSubscriber(pool, 'catalogue', SEARCH_SUBSCRIBER);
    // The relay hands every catalogue event to the search subscriber, which queues products.
    const deliver = async () => {
      for (let i = 0; i < 10_000; i++)
        if (!(await relayOnce(pool, 'catalogue', [searchSubscriber]))) return;
    };
    await deliver();
    // Start from now, as a new index would after a full load.
    await indexer.rebuild();
    const before = index.docs.size;
    expect(before).toBeGreaterThan(0);
    const maltId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = $1',
        [malt],
      )
    ).rows[0].id;
    expect(index.docs.get(maltId)).toMatchObject({
      name: `Maltina Classic ${tag}`,
      brand: `Maltina ${tag}`,
      category: `Soft drinks ${tag}`,
      synonyms: [`minerals${tag}`],
      live: true,
    });

    const fresh = newGtin();
    await inTransaction((c) =>
      loadCatalogueSeed(c, {
        categories: [],
        products: [
          {
            gtin: fresh,
            brand: `Peak ${tag}`,
            name: `Peak Milk ${tag}`,
            size: '400 g',
            category: `Soft drinks ${tag}`,
          },
        ],
        starterLists: {},
        synonyms: [{ term: `madara${tag}`, language: 'ha', product: fresh }],
      }),
    );
    await deliver();
    expect(await indexer.indexOnce()).toBeGreaterThanOrEqual(1);
    const peakId = (
      await pool.query<{ id: string }>(
        'SELECT id FROM catalogue.products WHERE gtin = $1',
        [fresh],
      )
    ).rows[0].id;
    expect(index.docs.get(peakId)).toMatchObject({
      synonyms: [`madara${tag}`, `minerals${tag}`],
      live: true,
    });
    expect(await indexer.indexOnce()).toBe(0);

    // A merged product leaves the index.
    await inTransaction((c) => products.service.merge(c, peakId, maltId));
    await deliver();
    await indexer.indexOnce();
    expect(index.docs.has(peakId)).toBe(false);
  });
});
