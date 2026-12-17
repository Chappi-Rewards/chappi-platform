# Payments

Paying for pickup orders (T11a). Shop accounts, terminals, payouts and settlement files follow
in T11 and T12.

## Public interface (`index.ts`)

- `payments(deps)` returns the Nest module, the `orders` service and `ordersSubscriber`.
  - `partner` is the `PaymentPartner` for shop and one-time accounts (Payrep, DECISIONS.md,
    money partners Option 2). The runtime picks it from `PAYMENT_PARTNER`: only `fake` exists
    until Payrep's API documentation and keys come, and the fake is refused in production. It
    signs callbacks with `PAYMENT_CALLBACK_SECRET` (32 bytes, base64; random when unset).
  - `orders` is Orders (`get`), `approve` is Identity's `approveSpending`, `ledger` is the
    Ledger (`post`, `pointsOf`, `spendPoints`, `chargeMerchantFee`).
- `orders.sendRefunds()` sends queued refunds through the partner; the API runs it every 30
  seconds.
- Subscriber `payments.orders` on Orders' events: `order.handed_over` settles, `order.cancelled`
  refunds.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/orders/{orderId}/payment | the order's shopper | The one-time account to pay the order by transfer, opened the first time; `paid` once the money is in. |
| POST /v1/orders/{orderId}/pay-with-points | the order's shopper | Approved with the PIN or fingerprint; the points must cover the total. Nothing is spent until handover. |
| POST /v1/payments/callbacks/{partner} | the partner, signed | A transfer notice. Recorded once per transfer; a short or late payment goes back to the payer. A `wallet:` reference funds a brand's campaign wallet (`walletFunding`, from Campaigns). |

## Money

- Transfer in: `collection`, debit `cash_at_partner`, credit Chappi's `orders_held`.
- Handover: points are spent into `orders_held`; then `order_settlement` moves the order total
  (the points' full value when paid with points) from `orders_held` to the store's
  `merchant_payable`, and the 4% `order_commission` is charged within the store's monthly fee
  cap.
- Cancel or overpayment: `order_refund`, debit `orders_held`, credit `cash_at_partner`, and the
  partner sends it.

## Data

`payments.checkouts` (one live checkout per order; a transfer checkout names its account),
`payments.collections` (one per partner transfer). Migration 0031 with database checks.

## Store money (`money(deps)`)

| Route | Who | What |
| --- | --- | --- |
| GET /v1/banks | store staff | Banks from the payment partner. |
| PUT /v1/stores/{storeId}/payout-account | store owner | Named by the bank first; the number is kept encrypted with its last four digits. |
| GET /v1/stores/{storeId}/wallet | owner or manager | Owed now, held bonuses, today's verified sales and points, the month's fees and cap. |
| GET /v1/stores/{storeId}/payouts, GET /v1/payouts/{id} | owner or manager | Each day's payout with its lines by kind (Ledger `merchantLines`). |
| GET /v1/stores/{storeId}/statements | owner or manager | Monthly sales, fees before and after the 2.5% cap, lines. |
| GET /v1/ops/payout-runs, POST .../{runId}/approve | ops_finance, ops_admin | The daily run, less open fraud holds; the second different approver sends it (PAYOUT_RUN_APPROVALS). |
| GET /v1/ops/shoppers/{shopperId}/points | ops | A shopper's points movements and balance. |

The API's worker builds yesterday's run once (migration 0035). Sending posts each line off the
store's payable and calls the partner's `sendPayout`.
