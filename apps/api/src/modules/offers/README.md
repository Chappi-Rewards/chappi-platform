# Offers and stock

Layer 2 of the model: each store's own price and stock for catalogue products (model rule 2:
merchants own price and stock). T06-1 builds stores, offers, stock movements, hiding and low
stock; the nearby query and offline sync follow in T06-2.

## Public interface (`index.ts`)

- `offers({ pool, products, roleAt })` returns the Nest module, the service and the catalogue
  subscriber. `products` is the Catalogue service; `roleAt` is Identity's store role check.
- `service.createStore(client, store)`: a trading store with owner, store type (independent or
  Chappi Store), shop type (provisions, pharmacy, bukka, beauty, other), city, area, landmark
  and location. Onboarding (field service) calls it; it publishes `store.created`.
- `service.nameOf(storeId)` for other modules.
- `service.hideStale(client)`: hides offers unconfirmed for `OFFER_CONFIRMATION_EXPIRY_DAYS`;
  a scheduled worker runs it. Listing already treats such offers as hidden.
- `service.recordMissedConfirmation(client, storeId)` and `clearMissedConfirmations`: Orders
  (T19) counts missed order confirmations; at `MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE` the
  store's offers are hidden until cleared.
- The subscriber `offers.catalogue` moves offers to the product kept when products merge.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/stores/{id} | signed in | The store. |
| GET /v1/stores/{id}/offers | signed in | Offers, newest confirmation first; hidden ones only with `includeHidden=true`. |
| PUT /v1/stores/{id}/offers/{productId} | the owner or a store manager | Price, stock (by a counted movement) and an optional low-stock threshold; confirms the offer. |

## Events

`store.created`, `offer.changed`, `offer.hidden` (stale or missed confirmations), `stock.low`
when stock falls to the offer's threshold.

Ranking, fees and campaigns never read `store_type` to favour a Chappi Store (rule 9).
