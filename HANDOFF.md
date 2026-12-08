# Handoff

## What changed
- T06-1: the Offers and stock module. Stores (owner, independent or Chappi Store, shop type,
  city and area, landmark, PostGIS location); offers set by the owner or a store manager, with
  stock moved only by counted movements; offers unconfirmed for 7 days hidden; a store's
  offers hidden after 3 missed order confirmations until cleared; stock.low at a per-offer
  threshold; offers moved to the kept product when catalogue products merge.
- Store names now fill the catalogue review queue.
- Migration 0024 (store city and area) with a database check; the contract's offer input gains
  an optional lowStockThreshold.

## Decisions
- DECISIONS.md, Offers and stock (T06).

## Open issues
- Workers for stale hiding and the other scheduled jobs (BACKLOG.md).
- Store creation runs inside onboarding, which the field service task wires.

## Next task
- T06-2: nearby query (under 300 ms on 2,000 stores and 400,000 offers, equal ranking for a
  Chappi Store) and the offline sync endpoint.
