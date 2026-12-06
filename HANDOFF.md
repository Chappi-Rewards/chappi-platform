# Handoff

## What changed
- U00-4g: merchant credit in the contract and mock, following the credit flow (steps 1 to 4).
- Stock credit: conventional or non-interest, approved up to two weeks of average purchases,
  only with consent to share Chappi sales history. Restock on stock credit must fit what is
  available; delivered goods become money owed.
- Repayments come out of each day's payout as a `credit_repayment` line, never more than 20%
  of the money in that day.
- Partner Store: the store sees its progress against all eight qualification rules. Growth
  credit is for Partner Stores only, paid to an approved supplier, up to three months of
  average sales and never more than ₦5 million, over up to 12 months.
- params.ts gains the Partner Store and growth credit values from docs/spec/params.md, with tests.

## Decisions
- The finance partner's decision is instant in the mock; the real Credit rail waits for it.
- Ops approval of Partner Stores, and removal after two months below standard, belong to the
  ops slice (U00-4i); the mock offers a seeded Partner Store for growth credit.
- Non-interest pricing (the murabaha cost-plus terms) comes from The Alternative Bank; the
  contract records only which product the store chose.

## Open issues
- Campaign holdout and placement attribution params come with the campaign slice (BACKLOG).

## Next task
- Review U00-4g; then U00-4h campaigns and Brand Hub.
