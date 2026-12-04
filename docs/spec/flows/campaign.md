# Flow: Brand campaign

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**3. Brand campaign**

1. The brand builds the campaign in Brand Hub; Campaigns forecasts eligible stores and buyers from current offers.
2. The brand uploads the FCCPC certificate and prefunds the wallet; Payments confirms the transfer and Ledger credits the wallet account.
3. Campaigns invites matched merchants; each opts in with one tap.
4. Verified sales draw rewards and buyer fees as in flow 1. The brand sees results within 5 minutes.
5. Merchant bonuses wait 7 days; Fraud and risk releases or claws them back.
6. At the end, or when the wallet is empty, Campaigns stops the campaign, Ledger returns any unspent balance to the brand and Reporting issues the results pack.
