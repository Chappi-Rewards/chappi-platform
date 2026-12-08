# Handoff

## What changed
- T09: the Fraud and risk module. Every sale.verified is checked against the four limits in
  params.ts: shopper units of a campaign product (3 a day, 10 a week), one phone at 2 stores a
  day, 3 times the store's baseline from its first 4 weeks, and the recorded stock.
- Outcome per sale, clean or flagged with reasons and details, recorded once with its
  duration; sale.cleared or sale.flagged published. Flagged sales go on one open case per store.
- Cases: notes, a hold (one person), and release, claw-back or suspension approved by a second
  person; case.decided and store.suspended published for the Ledger and other services.
- The store's payment-confirmed share is shown on its case as evidence only.
- Offers gains stockBefore. Migration 0027 with database checks; contract (stock rule,
  suspend, notes route, share), mocks and the ops console's labels updated.

## Acceptance
- One test per limit at the boundary (allowed) and one above it (flagged).
- 95th percentile check time under 200 ms with 1 million sales of history (local).

## Open issues
- Acting on store.suspended and case.decided, and the ops console screens (BACKLOG.md).

## Next task
- T10 checkpoint, per the combined order.
