# Catalogue

Layer 1 of the model: Chappi's master catalogue, one record per product (model rule 1). Chappi
builds and owns this catalogue; an outside registry such as GS1 is optional and off by default.
T05-1 built products, barcode lookup, the review queue and merging; T05-2 starter lists, the
seed loader and brand claims; T05-3 search with synonyms.

## Public interface (`index.ts`)

- `catalogue({ pool, registry, stores, storeOf })` returns the Nest module and the service.
  `registry` is an outside barcode registry (`BarcodeRegistry`), chosen in src/adapters.ts from
  `CATALOGUE_REGISTRY_ADAPTER`: `none` by default (`NoRegistry`), `fake` in tests. `stores` gives store names (Offers, T06);
  `storeOf` gives the store a caller acts for (Identity).
- `search` is where text search runs (`SearchIndex`), chosen in src/adapters.ts from
  `CATALOGUE_SEARCH_ADAPTER`: `postgres` by default, or `opensearch` with `OPENSEARCH_URL`
  (and `OPENSEARCH_INDEX`, `OPENSEARCH_USERNAME`, `OPENSEARCH_PASSWORD`). Both match name,
  brand, and synonyms of the product or its category; OpenSearch also forgives typos.
- `searchSubscriber` queues products for the index on every product event and on
  `catalogue.synonyms_changed`; `SearchIndexer.indexOnce()` sends the queue to the index (the
  API runs it every 2 seconds) and `rebuild()` sends everything, for a new index.
- `brandsOf` gives the brands a caller works for (Identity); `ledger` charges the claim fee.
- `loadCatalogueSeed(client, CATALOGUE_SEED)` loads categories, starter-list products, synonyms
  (per product or category, in en, pcm, yo, ha or ig) and the starter list per shop type from seed/catalogue-seed.ts; the API runs it at startup and it is
  safe to repeat. The seed is empty until the catalogue team supplies the lists.
- `claims.expire(client)` lapses claims past their year; a daily worker should run it.
- `validGtin`, `parseSize`, and the `Product` and `Submission` types.
- `service.alertOverdue(client)` publishes `catalogue.review_overdue` once per product waiting
  past `CATALOGUE_REVIEW_HOURS`; a scheduled worker should run it.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/catalogue/products?barcode= | signed in | The catalogue first, then GS1. A barcode GS1 knows becomes a pending product in the queue. Barcodes need a right check digit. |
| GET /v1/catalogue/products?q= | signed in | Live and pending products by name or brand. |
| POST /v1/catalogue/submissions | shop owner or staff | A product the catalogue lacks, pending review. Repeats of a submission ID return the same product. Unbarcoded products get a Chappi code. |
| GET /v1/ops/catalogue/submissions | catalogue, support, admin | Waiting products oldest first, with overdue and likely duplicates. |
| POST .../{id}/approve, .../{id}/reject | catalogue, support, admin | Live under the proposed brand and category, merged into a live product, or rejected with a reason. |
| GET /v1/catalogue/starter-lists/{shopType} | shops, field team, reviewers | The products a new shop of that type starts with. |
| GET, POST /v1/brands/{brandId}/claims | that brand's people | Ask to claim a live product; see the brand's claims. |
| GET /v1/ops/catalogue/claims, POST .../{id}/approve, .../{id}/reject | catalogue, support, admin | Approval draws the claim fee from the brand wallet (refused if short) for one year. |

## Merging

Every catalogue reference (images, synonyms, starter list items, brand claims, resolved
submissions) moves to the product kept; the merged record keeps its barcode so scans still find
the kept product. `product.merged` tells other modules to move theirs.

## Events

`product.created`, `product.updated` (status), `product.merged`, `product.claimed`,
`catalogue.review_overdue`.
