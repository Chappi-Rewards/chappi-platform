# Handoff

## What changed
- T05-1: the Catalogue module. Barcode lookup checks the catalogue, then GS1 (fake adapter
  until T05-3); a barcode GS1 knows becomes a pending product in the review queue. Stores
  submit missing products (Chappi code for unbarcoded goods). Ops approve, merge into a live
  product or reject with a reason; the queue shows overdue items and likely duplicates.
- Merging moves every catalogue reference to the product kept and publishes product.merged.
- Migration 0021: submission details, pg_trgm, an Uncategorised category, a database check.
- Contract: the queue gains overdue and possibleDuplicates.

## Decisions
- DECISIONS.md, Catalogue (T05): split, Uncategorised until review, free-text sizes kept,
  photo optional, check digits enforced, trigram duplicates.

## Open issues
- Store names in the queue are blank until Offers (T06) answers them.
- Workers for the overdue alert, ledger expiry and gap check (BACKLOG.md).

## Next task
- T05-2: starter lists per shop type from a seed file, the category list, brand claims
  (brand requests, ops approves, valid one year).
