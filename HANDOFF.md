# Handoff

## What changed
- U00-4l: the Ops console's merchants, shoppers and data requests in the contract and mock,
  following the U03 prompt.
- Merchants: search by name, owner or area and city; a profile with identity status, this
  month's sales and fees against the cap, credit owed, cases and notes. Fraud and admin can
  suspend a store, which stops its sales, and reinstate it.
- Shoppers: find by phone; every points movement (opening balance, earned, brand points,
  redeemed, bills) adds up to the balance.
- Data requests: the shopper asks for access or deletion in the app; support completes it with
  a note. Each completion is in the audit log.

## Decisions
- The slice came to about 1,000 lines, so catalogue review moves to U00-4m; support, field,
  cities and settings become U00-4n.
- The month figures used by the wallet and the merchant profile now come from one function.
- What deletion removes, and the response period, follow the Nigeria Data Protection Act and
  belong to Identity; the mock records the request and its completion.

## Open issues
- None new.

## Next task
- Review U00-4l; then U00-4m catalogue review, and U00-4n support, field, cities and settings.
