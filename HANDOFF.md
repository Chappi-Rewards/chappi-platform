# Handoff

## What changed
- T05-3: product search with synonyms. Text search runs through SearchIndex: PostgreSQL by
  default, OpenSearch when CATALOGUE_SEARCH_ADAPTER=opensearch and OPENSEARCH_URL are set.
  Both find a product by name, brand, or a synonym for the product or its category.
- The index follows product events: the catalogue's relay subscriber queues products
  (migration 0023), and an indexer the API runs every 2 seconds sends them on.
- The seed file now carries synonyms (en, pcm, yo, ha, ig); seed products publish
  product.created. T05 Catalogue is complete.

## Decisions
- DECISIONS.md, Catalogue (T05): search behind an interface, synonyms on documents.

## Open issues
- OpenSearch on staging and the 1-second check there wait for T01-2 (BACKLOG.md).
- Seed content (categories, starter lists, synonyms) awaits the catalogue team.

## Next task
- T06: Offers and stock (store records, each store's price and stock per product, stock
  checks, hidden offers), which also answers store names for the catalogue queue.
