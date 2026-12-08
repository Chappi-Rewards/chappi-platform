# Handoff

## What changed
- T08: the Verification module. Sales recorded at the till with lines priced from the store's
  offers; the till's sale ID makes a resend the same sale.
- Sale QR: signed, single use, 15 minutes; the signed-in shopper's claim verifies the sale.
- Phone code: 4 digits through Notifications (`sale_code`), five tries; confirmed, it verifies
  the sale for the number's account. Offline sales get the code on sync, good for 24 hours;
  expireOffline ends the rest unverified.
- payment_confirmed flag and verifyByPayment for Payments (T11).
- Offers takes stock off on sale.verified. Identity gains userForPhone and phoneHash.
- Migration 0026 (proof rule, client sale ID, payment flag, code hash, line names) with
  database checks; params for the phone code; contract and mocks updated.

## Acceptance
- A QR claimed twice, claimed after 15 minutes, or with an altered signature is refused.
- The same sale ID submitted twice is recorded once.
- No sale.verified without a matching code or payment: tested, and refused by the database.
- Scan to verified: well under 2 s locally; the staging load test waits for staging.

## Open issues
- New secret: VERIFICATION_QR_KEY (32 random bytes, base64) in the secrets store.
- Workers, points on sale views and paying with points (BACKLOG.md).

## Next task
- T09, per the combined order.
