# Fraud and risk

Real-time limits on every verified sale, and cases on flagged stores (services.md, Fraud and
risk; model.md, Fraud limits). Anomaly scoring comes in T33; the Ledger carries out holds and
claw-backs from the decisions published here.

## Public interface (`index.ts`)

- `fraud({ pool, stock, stores })` returns the Nest module, the rule `service`, the `cases`
  service and the subscriber `fraud.verification`. `stock` and `stores` are Offers and stock.
- The subscriber checks each `sale.verified` and keeps `sale.payment_confirmed` as evidence.
- `service.check(client, sale)`: clean or flagged with reasons and details, recorded once per
  sale with its duration (under 200 ms at the 95th percentile on 1 million sales of history).
- `service.outcome(db, saleId)`: `clean`, `flagged`, or null before the check. Campaigns pay
  campaign rewards only on clean sales.

## The limits (params.ts)

| Rule | Allowed | Flagged |
| --- | --- | --- |
| `shopper_unit_limit` | 3 units of one campaign-eligible product a Lagos day, 10 in any 7 days, per shopper | more |
| `phone_rewarded_at_too_many_stores` | rewards at 2 stores a Lagos day per phone | a 3rd store |
| `product_weekly_sales_above_baseline` | up to 3 times the store's weekly baseline of the product in any 7 days | more |
| `units_above_recorded_stock` | up to the recorded stock before the sale | more |

Only clean sales count towards a limit. Fraud keeps its own history of verified lines
(`risk.sale_units`). A store's baseline is its clean weekly sales of each product over its
first 4 weeks, worked out once those weeks have passed; until then, and for a product it did
not sell in them, there is no cap.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/ops/fraud-cases | ops support, fraud, finance, admin | Cases, newest first; `status` filters. |
| GET /v1/ops/fraud-cases/{id} | the same | One case: flags with their sales, holds and decisions, notes, and the store's payment-confirmed share. |
| POST /v1/ops/fraud-cases/{id}/notes | ops fraud, admin | A note as evidence. |
| POST /v1/ops/fraud-cases/{id}/hold | ops fraud, admin | Holds the store's campaign bonuses; one person. |
| POST /v1/ops/fraud-cases/{id}/actions | ops fraud, admin | Asks to release the hold, claw back (no more than is held) or suspend the store. |
| POST /v1/ops/fraud-cases/{id}/actions/approve, /reject | ops fraud, finance, admin | A second person decides; the database refuses the same person. |

## Events

`sale.cleared`, `sale.flagged` (reasons), `case.hold_placed`, `case.decided` (release, claw
back or suspend, with amounts and the flagged sales), `store.suspended`.

The payment-confirmed share is shown on a case as evidence only; it never relaxes a limit.
