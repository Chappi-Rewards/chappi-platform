# Handoff

## What changed
- U00-4e: the store's money in the contract and mock, following the payouts flow.
- Wallet: money due at the next payout, held campaign bonuses, today's sales and points, and
  this month's fees against the 2.5% cap.
- Payouts: one per working day, each line itemised (order payments, redemptions, transfers,
  released bonuses in; fees, merchant-funded points and credit repayments out). Today's is built
  live from the day's activity; the five working days before it and last month are sample history.
- Monthly statements with fees before and after the cap; the payout account shows only its last
  four digits.

## Decisions
- U00-4e covers wallet, payouts and statements; bills, airtime and credit move to U00-4f. Later
  slices: 4g campaigns, 4h distributor portal, 4i fraud, support, field and ops.
- A payout carries only money that passes through Chappi: in-store cash and POS payments reach
  the store directly and appear only in sales figures.
- Payouts are paid on the next working day, Monday to Friday; public holidays are not modelled.

## Open issues
- Public holidays for the payout calendar need a source (BACKLOG).

## Next task
- Review U00-4e; then U00-4f bills, airtime and credit.
