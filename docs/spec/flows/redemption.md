# Flow: Points redemption

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**7. Points redemption**

1. The shopper chooses to pay with points at any Chappi merchant by scanning the sale QR, and approves with their transaction PIN or fingerprint.
2. Ledger debits the points, oldest first, and credits the merchant the cash value from the funding pool (merchant-funded or brand-funded) behind those points.
3. The merchant receives that cash in the next payout.
4. A sale paid partly with points earns points only on the part paid in cash or by transfer. The part paid with points earns none, so a redemption never issues new points that a funder would have to pay for again.
