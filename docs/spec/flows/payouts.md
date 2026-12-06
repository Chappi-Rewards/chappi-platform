# Flow: Payouts and statements

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**8. Payouts and statements**

1. Every day, weekends and public holidays included, Ledger closes the previous day and calculates each merchant's payout: sales and collections, less fees within the cap, less credit repayments, plus released bonuses.
2. Payments sends the payout run to the partner; payout.settled confirms each transfer.
3. Reporting publishes the daily statement in the app and the monthly statement with every fee itemised.
