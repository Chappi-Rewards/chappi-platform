# Handoff

## What changed
- U01-3a: the Restock tab in the merchant app (no contract changes; every route existed).
- Distributors that serve the shop, each one's catalogue with prices and minimum orders, a
  basket that never goes below a minimum, and payment on delivery or with stock credit.
- My orders with each order's state and delivery window; confirm delivery in full, or count
  what is short so the shop pays only for what arrived (the order shows as disputed).
- Mock mode also sends a restock order to each distributor and the sample distributor confirms
  its own, so a delivery is waiting.

## Decisions
- U01-3 split in two to stay within 25 files: U01-3a Restock, U01-3b Wallet.
- Payment choices follow the contract (pay on delivery, stock credit). The design's "Pay now
  from your Chappi account" has no route yet (BACKLOG.md).
- The app acts as another sample user only in mock mode, through one actAs switch.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-3b: Wallet tab: next payout and today's figures, payouts, monthly statements, payout
  account with the bank list, credit and Partner Store progress.
