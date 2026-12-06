# Handoff

## What changed
- T02: Vitest runs test files one at a time (`fileParallelism: false`) to prevent
  interference between integration tests sharing PostgreSQL, Redis and relay workers.
- U00-4d: restock routing in the contract and mock, following the restock flow. The store sees
  the distributors that serve it and their prices, orders at or above each minimum quantity,
  and pays on delivery or with stock credit; the distributor accepts with a delivery window or
  declines with a reason; the store confirms what arrived.
- Delivered stock is added to the store's offers. A short delivery is recorded as disputed, and
  the routing fee is charged on delivered goods only, so it is never charged on an undelivered
  order.
- The mock gains a distributor user, Ibrahim Sani of Northern Star Distribution, chosen by the
  `mock-distributor` token. A distributor sees only its own orders.

## Decisions
- The event relay and tracing integration tests shared a PostgreSQL database and Redis, and
  their relay workers read the same outboxes. Running test files in parallel caused timeouts
  or missed events; serial execution addresses that interference. If a timeout recurs, use a
  separate database per test file.
- Stock credit is a payment choice on the order here; the credit offer, limit and repayments
  come with the wallet and credit slice (U00-4e).
- Dispute handling after a short delivery (photos, resolution) belongs to the distributor
  slice (U00-4g).

## Next task
- Review U00-4d after U00-4c (#23); then U00-4e wallet, payouts, statements, bills and credit.
