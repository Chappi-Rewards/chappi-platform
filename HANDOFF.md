# Handoff

## What changed
- T04-2: fee schedules and the merchant fee cap in the Ledger module. Every revenue line with
  a price in params.ts has a versioned schedule; the API syncs them at startup, closing the old
  version when a price changes. Fees round down to whole kobo; each fee entry cites its version.
- The monthly cap: a merchant's Chappi sales and fees are kept per Lagos month, locked while a
  fee is charged. Fees stop exactly at 2.5% of the month's sales; the rest posts to cap rebate,
  and revenue still records the whole fee. A replayed fee changes nothing.
- Ledger coverage stays at 100% of lines.

## Decisions
- DECISIONS.md, Ledger (T04).

## Open issues
- Nothing records merchant sales or charges fees yet; Verification (T08) and Orders call these.

## Next task
- T04-3: points issued as lots with their ledger credit, spent only through
  ledger.spend_points, expired through ledger.expire_points, the hourly points gap check,
  and GET /v1/me/points.
