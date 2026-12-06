# Handoff

## What changed
- Payouts go out every day, weekends and public holidays included, by the owner's decision.
- The operating model and the spec copies (players, model, stack, payouts flow) now say so.
- params.ts: MERCHANT_PAYOUT_MAX_DAYS and DISTRIBUTOR_PAYMENT_MAX_DAYS replace the working-day
  names; both stay 1. Nothing else used the old names.
- The mock pays each day's payout on the next calendar day; a Saturday payout is paid on Sunday.

## Decisions
- No public holiday calendar is needed; the BACKLOG item is removed.
- Bank reconciliation breaks are still cleared within one working day; that is staff work, not
  a payout.

## Open issues
- docs/spec copies are behind the operating model in other areas (northern cities, distributors,
  languages, credit). Refresh before the slices that depend on them.

## Next task
- Refresh docs/spec from the operating model; then U00-4g credit.
