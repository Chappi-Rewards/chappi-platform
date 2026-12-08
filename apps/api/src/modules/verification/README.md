# Verification

Sales and their proof (services.md, Verification; model.md, operating rules). The till records a
sale with its lines; it becomes verified only when the signed-in shopper claims its single-use
QR within 15 minutes, the shopper's phone confirms a one-time code, or a linked payment names
the shopper. How the shopper pays never decides it.

## Public interface (`index.ts`)

- `verification({ pool, qrKey, codes, roleAt, pricing, stores, shoppers, now? })` returns the
  Nest module and the service. `pricing` and `stores` are Offers and stock; `roleAt` and
  `shoppers` are Identity.
- `qrKeyFrom(env)` reads `VERIFICATION_QR_KEY`: 32 random bytes, base64, in the secrets store.
  It signs sale QRs and keys the stored hashes of phone codes.
- `SaleCodeSender` is how a sale code reaches a phone. `FakeSaleCodeSender` sends nothing and
  keeps the last code; Notifications provides the live one. The startup picks it from
  `SEND_CODE_ADAPTER`, as for sign-in codes; the fake is refused in production.
- `service.confirmPayment(client, saleId, 'terminal' | 'transfer')`: Payments (T11) marks a sale
  payment-confirmed. It never changes whether the sale is verified.
- `service.verifyByPayment(client, saleId, shopperUserId)`: verifies an open sale whose payment
  is confirmed and whose payer is known; refused otherwise.
- `service.reverseSale(client, saleId, reason)`: a verified sale is reversed (refunds); it shows
  as unverified and `sale.reversed` takes its rewards off.
- `service.expireOffline(client)`: offline sales not confirmed within 24 hours of the sale end
  unverified; a scheduled worker runs it.

## Routes

| Route | Who | What |
| --- | --- | --- |
| POST /v1/stores/{id}/sales | store staff | Records a sale priced from the store's offers; 201 with its QR, or 200 with the sale already recorded for that `clientSaleId`. With `recordedAt` it is an offline sale: no QR, and a code goes to `customerPhone`. |
| GET /v1/stores/{id}/sales | store staff | The store's sales, newest first. |
| GET /v1/sales/{id} | store staff or its shopper | The sale; staff see its QR while it can be claimed. |
| POST /v1/sales/{id}/phone-code | store staff | Sends a 4-digit code to the shopper's number; a new code ends the last. |
| POST /v1/sales/{id}/phone-code/confirm | store staff | The code the shopper reads back; five wrong tries end it. |
| POST /v1/sale-claims | shopper | Claims a sale QR. Refused if the signature is wrong (400), it was claimed (409) or it expired (410). Paying with points is not open yet. |

## Rules in the database (migration 0026)

A sale moves to verified only with its proof: a QR claimed by the same shopper, a confirmed code
for that shopper's number, or a confirmed payment. The till's sale ID is unique per store. QR
tokens and codes are stored only as hashes.

## Events

`sale.created`, `sale.verified` (shopper, method, lines with barcode and campaign eligibility,
payment-confirmed flag), `sale.unverified`, `sale.payment_confirmed`. Offers takes stock off on
`sale.verified`; the Ledger, Campaigns and Fraud read it in their tasks.
