# Flow: Merchant credit

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**9. Merchant credit**

1. The merchant applies in the app and consents to sharing sales history.
2. Credit rail sends the history to the finance partner, which decides and disburses.
3. The finance partner sends the repayment schedule; Ledger deducts repayments from payouts and posts Chappi's 1% referral fee.
