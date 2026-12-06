# Handoff

## What changed
- U00-4b: the contract's sales slice, following the in-store sale and redemption flows. The till
  records a sale and gets a single-use QR; the shopper scans it to earn points, or pays with
  points after a PIN or fingerprint approval; a shopper without the app is verified by phone code.
- A sale resent with the same clientSaleId is recorded once, as offline sync needs.
- The mock now has a sample shopper (Aisha Bello, 2,450 points) beside the merchant, chosen by
  the bearer token, so two apps can share one mock.

## Decisions
- The phone-code window uses SALE_QR_EXPIRY_MINUTES; the spec gives the code no separate expiry.
- The owner decided that a sale paid partly with points earns points only on the cash part; it is
  step 4 of the redemption flow and the mock follows it.
- A fingerprint approval is checked on the phone; the API records only the method.

## Open issues
- The owner approved react-native-web, openapi-fetch and openapi-typescript (DECISIONS.md).
- The backend event and tracing integration tests time out intermittently in CI (BACKLOG).

## Next task
- Merge this PR to land U00-4a and U00-4b on main; then U00-4c online orders and restock.
