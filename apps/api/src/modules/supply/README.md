# Supply routing

Restock orders between stores and the distributors that serve them (flows/restock.md), and the
distributor portal's figures.

## Public interface (`index.ts`)

- `supply(deps)` returns the Nest module and the service. Dependencies: `suppliersOf`
  (Identity: supplier memberships), `roleAt`, `stores` (Offers: `store`, `receiveRestock`),
  `products` (Catalogue), `sales` (Verification: `unitsSold`, `storeActivity`), `credit`
  (stock credit: `available`, `draw`), `campaigns` (`forDistributor`) and the Ledger.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/stores/{storeId}/suppliers | store staff | Distributors linked to the store. |
| GET /v1/suppliers/{id}/offers | store staff, distributors | Prices and minimum quantities. |
| PUT /v1/suppliers/{id}/offers/{productId} | the distributor | On a live catalogue product. |
| POST /v1/stores/{storeId}/restock-orders | store staff | The same `clientOrderId` returns the order (200). Stock credit needs enough credit. |
| GET /v1/stores/{storeId}/restock-orders, GET /v1/suppliers/{id}/restock-orders | each side | Newest first, by `status`. |
| GET /v1/restock-orders/{id} | either side | |
| POST .../accept, .../decline | the distributor | A future delivery window; a reason. |
| POST .../dispatch | the distributor | An accepted order leaves for the shop; the store still confirms delivery. |
| POST .../confirm-delivery | the store | Every line's received quantity; stock goes up; short is `disputed`; the 1% routing fee is posted to the distributor's `supplier_payable` on the value received; stock credit is drawn on that value. |
| GET /v1/suppliers/{id}/profile, stores, settlements, campaigns, reps | the distributor | Fill rate, sell-through, settlements (paid next day), campaigns on its products, reps and shop activation bonuses. |

## Data

Migrations 0010 and 0036: suppliers (cities, categories), reps, linked stores, offers,
restock orders and lines. Events on `supply.outbox`: `supplier_offer.set`, `restock.placed`,
`accepted`, `declined`, `dispatched`, `delivered`, `disputed`.
