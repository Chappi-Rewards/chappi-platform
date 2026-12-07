# Handoff

## What changed
- U00-4m: catalogue review in the contract and mock, following the U03 prompt and the
  Catalogue service.
- A store adds a product the catalogue lacks (barcoded or not); it waits in review and the store
  can already see it. A barcode already in the catalogue is refused.
- Ops support or admin sees the queue, oldest first, with the store that sent each product; puts a
  product live, merges it into an existing live product, or rejects it with a reason the store sees.
  Each decision is in the audit log; deciding twice answers 409.

## Decisions
- Merging removes the duplicate, so the catalogue keeps one record per product.
- A rejected product leaves the catalogue; the store can submit it again with the fix.

## Open issues
- None new.

## Next task
- Review U00-4m after U00-4l (#35); then U00-4n support, field, cities and settings.
