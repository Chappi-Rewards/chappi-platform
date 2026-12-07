# Handoff

## What changed
- U01-3b: the Wallet tab in the merchant app, completing U01-3.
- Contract: GET /v1/banks (listBanks) returns the banks and codes the payout account takes;
  mock, example and README line added.
- Wallet: next payout and its account, today's payout itemised, held bonuses, this month's fee
  share against the cap; Payouts; Statements and one statement with the cap applied.
- Payout account: choose the bank, type the 10-digit number, the bank confirms the name.
- Credit: stock credit status, money owed and the repayment cap; Partner Store rules one by
  one; apply for stock credit or, as a Partner Store, growth credit paid to a supplier.
  Non-interest or conventional; consent to share sales history is required.

## Decisions
- The finance partner is not named in the app: there is no parameter for it yet.
- Statement PDF and sharing with a bank, and the PIN step on account changes, wait for routes
  (BACKLOG.md). Bills from the Wallet tab are U01-4.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-4: bills, alerts, help, me/shop/staff, offline sales queue and SyncBadge.
