# Handoff

## What changed
- U01-2: products and online orders in the merchant app.
- Contract: PUT /v1/stores/{storeId}/offers/{productId} (setStoreOffer) sets the shop's price and
  stock for a catalogue product, including one still in review; mock, example and test added.
- Products (from Home): list with price and stock, edit, add from the catalogue by name or
  barcode, and send a new product for review that goes on sale at once.
- Orders tab: New, Preparing and Ready lanes; accept with the countdown, decline with a reason,
  packed with items out (refunded), hand over with the six-digit pickup code.
- Logic in products.ts, orders.ts and money.ts, tested against the in-app API.

## Decisions
- Typed naira becomes kobo by text parsing (at most two decimal places), never floats.
- In mock mode, sign-in places two sample orders as the sample shopper so the tab has content.
- Low stock lane and barcode scanning by camera left out: no threshold rule yet, and the camera
  needs expo-camera (BACKLOG.md).

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-3: restock and delivery, wallet, payouts and statements, credit.
