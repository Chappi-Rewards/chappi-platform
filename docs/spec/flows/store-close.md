# Flow: Chappi Store close

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**10. Chappi Store close**

1. The store manager counts cash and closes the shift in the app.
2. Offers and stock reconciles stock movements; Ledger reconciles cash and transfers to sales.
3. Reporting posts the store's daily four-wall result to the Chappi Stores unit.
