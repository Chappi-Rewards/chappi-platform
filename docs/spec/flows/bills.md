# Flow: Bills and airtime

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**6. Bills and airtime**

1. The merchant or shopper selects a bill, airtime or data purchase.
2. Bills and airtime sends it to the aggregator with a unique reference and checks the float.
3. On success, Ledger records the merchant's commission and Chappi's 1%; points spent are debited if the shopper paid with points.
