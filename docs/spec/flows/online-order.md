# Flow: Online order

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**2. Online order**

1. The shopper searches; OpenSearch returns products, and Offers and stock returns in-stock offers within the delivery or pickup radius.
2. Orders creates the order; Payments takes payment by transfer or card through the partner, held until delivery.
3. Notifications alerts the merchant in the app and on WhatsApp; Orders cancels and refunds if not accepted in 10 minutes.
4. For delivery, Orders books a delivery partner and issues a handover code. For pickup, the shopper shows the code.
5. The code is confirmed at handover; Verification publishes sale.verified, and the sale continues from step 6 of flow 1, the fraud check.
6. Ledger posts the 4% commission and releases the merchant's share to the next payout.
