# Handoff

## What changed
- U00-4f: bills and airtime in the contract and mock, following the bills flow. Billers for
  airtime, data, the three cities' electricity companies and TV, with their amount limits.
- A shopper buys with points after a PIN or fingerprint approval; a store buys from its next
  payout, shown as a `bill_purchases` line. A failed purchase is refunded at once.
- Prepaid electricity returns a token. A resent clientPurchaseId returns the first purchase.
- The PIN check is shared by sales and bills, so lockout counts across both.

## Decisions
- Credit moves out of this slice: docs/spec/flows/credit.md predates the operating model's
  Partner Store and growth credit step, so the spec copy is refreshed first (next task), then
  credit is built from it.
- Chappi's 1% bills commission is recorded by Ledger; the store's own commission rate comes
  from the aggregator and is not in params.ts yet (BACKLOG).

## Open issues
- docs/spec copies are behind the operating model (northern cities, distributors, languages,
  credit). Refresh before the slices that depend on them.

## Next task
- Review U00-4f; then refresh docs/spec from the operating model; then U00-4g credit.
