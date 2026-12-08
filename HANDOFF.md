# Handoff

## What changed
- T05-2: starter lists, the seed loader and brand claims in the Catalogue module.
  loadCatalogueSeed loads categories, starter-list products (Chappi codes for unbarcoded ones)
  and each shop type's list from seed/catalogue-seed.ts at startup; repeating it changes nothing.
  The seed is empty until the lists come from the catalogue team.
- Brand claims: a brand asks to claim a live product, ops approve or reject with a reason;
  approval draws the ₦50,000 claim fee from the brand wallet through the ledger (refused if the
  wallet is short), lasts a year and publishes product.claimed; claims lapse after their year.
- GS1 is now optional and off by default; Chappi's own catalogue is the source.
- Migration 0022 with a database check; 6 routes in the contract with mock handlers.

## Decisions
- DECISIONS.md, Catalogue (T05): own catalogue first, claim fee from the wallet.

## Open issues
- Seed content (categories and starter lists) awaits the catalogue team.
- Shop type lists differ between the field app and the spec (BACKLOG.md).

## Next task
- T05-3: product search in OpenSearch, updated from product events, with a synonym file.
