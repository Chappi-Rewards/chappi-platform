# Offers and stock

Layer 2 of the model: each store's own price and stock for catalogue products (model rule 2:
merchants own price and stock). T06-1 builds stores, offers, stock movements, hiding and low
stock; T06-2 adds the nearby query and offline sync.

## Public interface (`index.ts`)

- `offers({ pool, products, roleAt })` returns the Nest module, the service and the catalogue
  subscriber. `products` is the Catalogue service; `roleAt` is Identity's store role check.
- `service.createStore(client, store)`: a trading store with owner, store type (independent or
  Chappi Store), shop type (provisions, pharmacy, bukka, beauty, other), city, area, landmark
  and location. Onboarding (field service) calls it; it publishes `store.created`.
- `service.hideStale(client)`: hides offers unconfirmed for `OFFER_CONFIRMATION_EXPIRY_DAYS`;
  a scheduled worker runs it. Listing already treats such offers as hidden.
- `service.recordMissedConfirmation(client, storeId)` and `clearMissedConfirmations`: Orders
  (T19) counts missed order confirmations; at `MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE` the
  store's offers are hidden until cleared.
- `service.nearby(productId, { lat, lng, radiusM?, limit? })`: in-stock, confirmed offers near a
  point, nearest first, then cheapest. Equal distance to the metre and equal price give equal
  rank; the store type plays no part.
- `service.sync(client, caller, storeId, batch)`: applies offline changes whose known version
  still matches and returns the rest as conflicts with the offer as it is now.
- `service.priceLines(db, storeId, productIds)`: the store's offer, price, name and barcode for
  each product of a sale (Verification).
- `service.takeSaleStock(client, sale)`: a verified sale's units come off stock by `sale`
  movements, never below zero; a sale already applied is skipped. The subscriber
  `offers.verification` runs it on `sale.verified`.
- `service.pointsRateOf(db, storeId)` and `PUT /v1/stores/{id}/points-rate` (owner only, 50 to
  500 basis points): the points the store gives on each sale; `store.points_rate_changed`.
- `service.stockBefore(db, storeId, saleId, productIds)`: recorded stock as it stood before a
  sale took its units off, whether or not it has been applied yet (Fraud's stock ceiling).
- `service.nameOf(storeId, db?)` reads on the caller's connection when given one.
- The subscriber `offers.catalogue` moves offers to the product kept when products merge.

- `lowestPrices(db, productIds)`: the lowest price of each product among listed, in-stock,
  confirmed offers at active stores (the shopping list's estimate).

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/stores | signed in | Active stores: nearest first within `radiusM` given `lat` and `lng`, else by name. |
| GET /v1/stores/{id} | signed in | The store. |
| GET /v1/stores/{id}/offers | signed in | Offers, newest confirmation first; hidden ones only with `includeHidden=true`. |
| PUT /v1/stores/{id}/offers/{productId} | the owner or a store manager | Price, stock (by a counted movement) and an optional low-stock threshold; confirms the offer. |
| POST /v1/stores/{id}/sync | the owner or a store manager | A batch of offline changes, each with a client ID and the offer version last seen. The same batch sent again gets its first answer and changes nothing. |
| GET /v1/catalogue/products/{id}/nearby | signed in | Nearby offers within `radiusM` (default `NEARBY_DEFAULT_RADIUS_METRES`). |

## Events

`store.created`, `offer.changed`, `offer.hidden` (stale or missed confirmations), `stock.low`
when stock falls to the offer's threshold.

Offers carry a `version` that goes up with every change.

Ranking, fees and campaigns never read `store_type` to favour a Chappi Store (rule 9).
