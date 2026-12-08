# Catalogue

Layer 1 of the model: Chappi's master catalogue, one record per product (model rule 1). T05-1
builds products, barcode lookup, the review queue and merging; starter lists and brand claims
(T05-2) and search in OpenSearch with the live GS1 adapter (T05-3) follow.

## Public interface (`index.ts`)

- `catalogue({ pool, registry, stores, storeOf })` returns the Nest module and the service.
  `registry` is the GS1 Nigeria lookup (`BarcodeRegistry`; `FakeRegistry` for tests), chosen in
  src/adapters.ts from `CATALOGUE_REGISTRY_ADAPTER`. `stores` gives store names (Offers, T06);
  `storeOf` gives the store a caller acts for (Identity).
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

## Merging

Every catalogue reference (images, synonyms, starter list items, brand claims, resolved
submissions) moves to the product kept; the merged record keeps its barcode so scans still find
the kept product. `product.merged` tells other modules to move theirs.

## Events

`product.created`, `product.updated` (status), `product.merged`, `catalogue.review_overdue`.
