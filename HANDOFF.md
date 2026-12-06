# Handoff

## What changed
- U00-4c: online orders for pickup in the contract and mock, following the online order flow.
  The shopper orders, payment is held, the store accepts within ORDER_ACCEPTANCE_MINUTES or the
  order is cancelled and refunded; the store packs it, removing items it lacks, and the shopper's
  six-digit code at the counter turns it into a verified sale with points.
- Stock drops when an order is placed and returns if it is cancelled.
- The store sees the 4% commission on every order before it accepts; it never sees the handover
  code. Sale verification gains `order_handover`.

## Decisions
- Orders and restock are split: U00-4c orders (this PR), U00-4d restock. The later slices move
  one letter: 4e wallet and payouts, 4f campaigns, 4g distributors, 4h fraud, support and ops.
- Pickup only. Delivery comes with the Delivery service (months 6 to 12 in the build order).
- Hiding a store's offers after MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE missed orders belongs to
  Offers and stock; the mock does not model it yet (BACKLOG).

## Open issues
- The backend event and tracing integration tests time out intermittently in CI (BACKLOG).

## Next task
- Review U00-4c; then U00-4d restock.
