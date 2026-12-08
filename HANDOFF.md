# Handoff

## What changed
- T04-1: the Ledger module (apps/api/src/modules/ledger). post() refuses unbalanced, empty,
  fractional or zero postings before writing, replays a repeated idempotency key, and refuses
  the same key for a different posting. reverse() posts the mirror once. Reads: balance,
  entries by source, trial balance. Accounts open on first use. Every posting publishes
  ledger.transaction_posted.
- Acceptance: 10,000 random postings leave the trial balance at zero, every transaction
  balanced and every stored balance equal to its entries; a replayed key writes nothing.
- Coverage: Ledger at 100% of lines, held at 90% or more in vitest.config.

## Decisions
- DECISIONS.md, Ledger (T04): split, number amounts, seeded property test.

## Open issues
- Nothing posts to the ledger yet; Verification (T08) and the fee and points parts call it.

## Next task
- T04-2: fee schedules versioned from params.ts, fee entries with their version, and the
  2.5% monthly merchant fee cap with the remainder to the cap rebate account.
