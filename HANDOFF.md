# Handoff

## What changed
- U00-4k: the Ops console's money safety in the contract and mock, following the U03 prompt and
  the fraud engine in docs/spec/stack.md.
- Fraud cases: flags from the limits, hold a store's bonuses, then request a release or a
  claw-back; a second, different person approves or rejects. Every decision is kept on the case.
- Payout runs: the day's run shows money left out by open holds, and goes to the bank only after
  two different approvers.
- Audit log: every ops write, with who did it, readable by admins.
- The `ops` role splits into ops_support, ops_fraud, ops_finance and ops_admin, with a mock user
  for each.

## Decisions
- Acceptance from U03: support can look but never hold, release or approve; a claw-back or
  release never completes without a second approver; the tests prove both.
- Claw-backs come out of held bonuses, never more than is held. The Ledger reversal entry that
  follows belongs to the Fraud and Ledger T-tasks.

## Open issues
- None new.

## Next task
- Review U00-4k after U00-4j (#33); then U00-4l merchants, shoppers, catalogue review and data
  requests.
