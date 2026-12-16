# Orders

Shopping lists and pickup orders with the 10-minute acceptance window (services.md, Orders;
T19). Delivery jobs come later.

## Public interface (`index.ts`)

- `orders(deps)` returns the Nest module, the `lists` service and the `pickup` service.
  - `products` is the Catalogue (`sellable`), `prices` is Offers and stock (`lowestPrices`).
  - `offers` is Offers and stock (`orderable`, `nameOf`, `pointsRateOf`,
    `recordMissedConfirmation`); `roleAt` is Identity's store role; `sales` is Verification
    (`recordOrderSale`); `codeKey` keys the handover codes (the runtime derives it from
    `VERIFICATION_QR_KEY`).
- `pickup.expireUnaccepted(client)` cancels and refunds orders past their acceptance window and
  counts the store's missed confirmation; the API runs it every 15 seconds.
- `commissionOn(totalKobo)`: the online order commission at `ONLINE_ORDER_COMMISSION_BPS`.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/me/shopping-list | shopper | The list, each product priced at the lowest current price at a Chappi shop, with an estimate. |
| PUT /v1/me/shopping-list/items/{productId} | shopper | Sets the quantity, 0 to 999; 0 takes the product off. |
| POST /v1/orders | shopper | Places a pickup order at one store from its listed, in-stock offers. The app's `clientOrderId` makes a resend the same order (201, then 200). |
| GET /v1/me/orders | shopper | The shopper's orders, newest first, with their handover codes. |
| GET /v1/stores/{storeId}/orders | store staff | The store's orders, optionally by `status`; never the code. |
| GET /v1/orders/{orderId} | the shopper or store staff | One order. |
| POST /v1/orders/{orderId}/accept | store staff | Within the window; after it, `order_expired`. |
| POST /v1/orders/{orderId}/ready | store staff | Packed; `unavailableProductIds` come off with their price. |
| POST /v1/orders/{orderId}/handover | store staff | With the shopper's code. Verification records a verified online sale (`order_handover`), which then flows like any sale: stock, fraud check, points. |
| POST /v1/orders/{orderId}/cancel | the shopper before acceptance; staff before handover | With a reason; the payment is refunded. |

## Rules

- The handover code is six digits derived from the order ID and the key; the database keeps
  only its keyed hash, and only the shopper sees it.
- The payment is `held` until handover (`released`) or cancel (`refunded`); the database ties
  it to the status (migration 0030). Payments (T11) moves the money on these events.
- Stock comes off when the handover sale is verified, as for a sale at the till.

## Events

`shopping_list.changed`, `order.placed`, `order.accepted`, `order.ready` (with the new total),
`order.handed_over` (with the sale, total and commission), `order.cancelled` (with the reason
and total).
