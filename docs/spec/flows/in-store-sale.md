# Flow: In-store verified sale

Source: platform specification tab: Core flows. Copied word for word from the Chappi operating model; change the source document, not this file.

## Core flows

Each flow names the service that acts at each step. Every step that changes a record publishes an event, and every step is safe to retry: requests carry an idempotency key, so a dropped connection never records a sale or a payment twice.

**1. In-store verified sale**

1. The cashier scans products in Chappi for Business; Offers and stock prices each line from the store's offers.
2. Verification creates the sale with its lines and returns a signed, single-use sale QR that expires in 15 minutes. The merchant's screen shows it.
3. The shopper scans the QR in the Chappi app. Verification checks the signature, the expiry and that the QR is unclaimed, ties the sale to the signed-in shopper and publishes sale.verified.
4. Without the app, the cashier enters the shopper's number instead; Verification sends a one-time code by SMS, the shopper reads it back, and the confirmed code publishes sale.verified. Offline, the sale is stored on the phone and verified within 24 hours by a code sent on sync; points wait until then.
5. Payment is separate from verification. If the merchant has linked their terminal, Chappi for Business sends the sale total to it and Payments records the amount and method the terminal reports; if the shopper pays by transfer to the shop's account, Payments matches the transfer to the sale. Either marks the sale payment-confirmed. Cash and unlinked terminals leave it unmarked, and the sale is still verified.
6. Fraud and risk checks the sale against the limits in under 200 milliseconds. A breach marks it flagged and stops campaign rewards.
7. Ledger posts the merchant-funded points, the 0.5% rewards fee and, for campaign products, the brand-funded points and the held merchant bonus.
8. Campaigns counts the shopper as a verified buyer for the day, once per campaign, and Ledger charges the brand ₦80 from its wallet.
9. Offers and stock reduces stock; Notifications sends the shopper a receipt with points earned.
