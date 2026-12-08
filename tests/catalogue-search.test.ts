import { describe, expect, it } from 'vitest';
import { OpenSearchIndex } from '../apps/api/src/modules/catalogue/index.js';
import { catalogueSearch } from '../apps/api/src/adapters.js';
import type { Fetch } from '../apps/api/src/modules/notifications/index.js';

function network(...answers: { status?: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn: Fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    const answer = answers.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  };
  return { calls, fetchFn };
}

const settings = {
  url: 'https://search.chappi.internal',
  index: 'products',
  username: 'chappi',
  password: 'secret',
};
const doc = {
  id: 'p1',
  name: 'Maltina Classic',
  brand: 'Maltina',
  category: 'Soft drinks',
  size: '330 ml',
  gtin: '96385074',
  synonyms: ['minerals'],
  live: true,
};

describe('the OpenSearch index', () => {
  it('creates the index with its mapping once, then sends products in bulk', async () => {
    const net = network(
      { status: 404, body: {} },
      { body: { acknowledged: true } },
      { body: { errors: false, items: [] } },
    );
    const index = new OpenSearchIndex(settings, net.fetchFn);
    await index.upsert([doc]);
    expect(net.calls[0]).toMatchObject({
      url: 'https://search.chappi.internal/products',
      init: { method: 'HEAD' },
    });
    expect(
      (net.calls[0].init.headers as Record<string, string>).Authorization,
    ).toBe(`Basic ${Buffer.from('chappi:secret').toString('base64')}`);
    const mapping = JSON.parse(String(net.calls[1].init.body));
    expect(Object.keys(mapping.mappings.properties)).toEqual(
      expect.arrayContaining(['name', 'brand', 'synonyms', 'live']),
    );
    expect(net.calls[2].url).toBe('https://search.chappi.internal/_bulk');
    const lines = String(net.calls[2].init.body)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines).toEqual(
      [
        { index: { _index: 'products', _id: 'p1' } },
        { ...doc, id: undefined },
      ].map((l) => JSON.parse(JSON.stringify(l))),
    );
    // The index is checked once per process.
    const more = network({ body: { errors: false, items: [] } });
    const again = new OpenSearchIndex(settings, more.fetchFn);
    again['ready'] = true;
    await again.upsert([doc]);
    expect(more.calls).toHaveLength(1);
  });

  it('removes products and searches name, brand and synonyms with typo tolerance', async () => {
    const net = network(
      { body: {} },
      { body: { errors: false } },
      { body: { hits: { hits: [{ _id: 'p1' }, { _id: 'p2' }] } } },
    );
    const index = new OpenSearchIndex(settings, net.fetchFn);
    await index.remove(['p1']);
    expect(String(net.calls[1].init.body).trim()).toBe(
      JSON.stringify({ delete: { _index: 'products', _id: 'p1' } }),
    );
    expect(await index.search('minarals', 5)).toEqual(['p1', 'p2']);
    const query = JSON.parse(String(net.calls[2].init.body));
    expect(query.size).toBe(5);
    expect(JSON.stringify(query)).toContain('"fuzziness":"AUTO"');
    expect(JSON.stringify(query)).toContain('synonyms');
  });

  it('fails loudly when OpenSearch refuses', async () => {
    await expect(
      new OpenSearchIndex(
        settings,
        network({ status: 500, body: {} }).fetchFn,
      ).search('x', 5),
    ).rejects.toThrow('opensearch answered 500');
    const partial = network(
      { body: {} },
      {
        body: {
          errors: true,
          items: [{ index: { error: { reason: 'mapping' } } }],
        },
      },
    );
    await expect(
      new OpenSearchIndex(settings, partial.fetchFn).upsert([doc]),
    ).rejects.toThrow('mapping');
    expect(
      await new OpenSearchIndex(settings, network().fetchFn).upsert([]),
    ).toBeUndefined();
  });

  it('is chosen at startup only when its address is given', () => {
    expect(catalogueSearch({}, {} as never).constructor.name).toBe(
      'PostgresSearch',
    );
    expect(
      catalogueSearch(
        { CATALOGUE_SEARCH_ADAPTER: 'opensearch', OPENSEARCH_URL: 'https://s' },
        {} as never,
      ).constructor.name,
    ).toBe('OpenSearchIndex');
    expect(() =>
      catalogueSearch({ CATALOGUE_SEARCH_ADAPTER: 'opensearch' }, {} as never),
    ).toThrow('OPENSEARCH_URL');
    expect(() =>
      catalogueSearch({ CATALOGUE_SEARCH_ADAPTER: 'solr' }, {} as never),
    ).toThrow('solr');
  });
});
