# Handoff

## What changed
- T06-2: the nearby query and offline sync in the Offers and stock module.
- GET /v1/catalogue/products/{id}/nearby: in-stock, confirmed offers within a radius, nearest
  first, then cheapest; equal distance and price rank equally whatever the store type.
- POST /v1/stores/{id}/sync: applies changes whose known version matches, returns the rest as
  conflicts with the current offer; a resent batch returns its first answer and changes nothing.
- Offers now carry a version. Migration 0025 keeps each batch's answer, with a database check.
- Params: nearby default, minimum and maximum radius; sync batch size. Contract and mocks updated.

## Acceptance
- 2,000 stores and 400,000 offers: under 300 ms in the test (about 10 ms in the database).
- Chappi Store and independent store at the same price and distance share rank 1.
- The same sync batch twice changes nothing the second time.

## Decisions
- DECISIONS.md, Offers and stock (T06).

## Open issues
- Workers for stale hiding and the other scheduled jobs (BACKLOG.md).
- The merchant app does not yet send versions; it adopts the sync route with its offline queue.

## Next task
- T08, per the combined order.
