# Orders

Shopping lists, and later pickup orders, the 10-minute acceptance window and delivery jobs
(services.md, Orders; T20).

## Public interface (`index.ts`)

- `orders({ pool, products, prices })` returns the Nest module and the `lists` service.
  `products` is the Catalogue (`sellable`), `prices` is Offers and stock (`lowestPrices`).

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/me/shopping-list | shopper | The list: each product with its quantity and lowest current price at a Chappi shop (null when no shop has it), and an estimate of the total and the points at the default rate. |
| PUT /v1/me/shopping-list/items/{productId} | shopper | Sets the quantity, 0 to 999; 0 takes the product off. |

Each shopper has one active list (database rule, migration 0029). Every change publishes
`shopping_list.changed`; brands see list additions only in aggregate (20 or more shoppers).
