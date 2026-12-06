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
- A sale paid partly with points still earns points on its full total in the mock. The spec does
  not say whether points paid count; Ledger (T-task) must settle it. Added to BACKLOG.
- A fingerprint approval is checked on the phone; the API records only the method.

## Open issues
- #19 lands U00-2b to U00-3c on main; #20 (U00-4a) is stacked on it, and this PR on #20.
- react-native-web (#16), openapi-fetch and openapi-typescript (#20) await approval.

## Next task
- Review U00-4b; then U00-4c online orders and restock.
