# Flow: Collections at the till

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**5. Collections at the till**

1. Each shop has a dedicated bank account from the payment partner, shown as a QR code and account number at the till.
2. A shopper pays by transfer; Payments receives the partner's notice and publishes payment.received.
3. If the shopper's number is linked, the payment is attached to the open sale and verifies it without a code.
4. Ledger records the collection and Chappi's 0.2% share, and the money joins the next payout.
