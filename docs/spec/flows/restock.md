# Flow: Restock routing

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**4. Restock routing**

1. Offers and stock raises a low-stock alert; the merchant taps reorder.
2. Supply routing sends the order to the distributor serving that product and area, or to Chappi Retail where managed supply is live.
3. The distributor accepts in the Supplier portal and sets a delivery window.
4. The merchant confirms delivery in the app; Offers and stock adds the stock.
5. Payments settles the merchant's payment to the distributor; Ledger charges the distributor the 1% routing fee.
