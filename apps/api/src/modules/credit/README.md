# Credit rail

Stock and growth credit from the finance partner (flows/credit.md), on the store's consent to
share its Chappi sales history.

## Public interface (`index.ts`)

- `credit(deps)` returns the Nest module and the service. `facts` brings what each module knows
  of the store (Offers: opened, missed stock checks; Verification: weeks with sales; Ledger:
  monthly sales and redemptions; Fraud: flag rate; Orders: acceptance; Supply: weekly purchases
  and open stock-credit orders). `partner` is the `CreditPartner` (fake outside production;
  `CREDIT_PARTNER` in the runtime).
- `available` and `draw` serve Supply's stock-credit restock orders; `repayFromPayout` serves
  the payout run (never more than CREDIT_REPAYMENT_MAX_PAYOUT_BPS of a payout).

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/stores/{storeId}/credit | owner or manager | Consent, both lines, what is owed, the repayment cap, Partner Store rules. |
| POST /v1/stores/{storeId}/credit/applications | owner or manager | Stock credit: two weeks of average restock purchases, once. Growth credit: Partner Stores only, paid to a linked supplier, up to three months of sales and GROWTH_CREDIT_MAX_KOBO. |
| GET /v1/stores/{storeId}/credit/applications | owner or manager | Decisions, newest first. |

## Data

Migration 0037: store consents, decisions on `credit.applications`, draws per restock order,
repayments per payout line. Events on `credit.outbox`: `credit.approved`, `credit.declined`,
`credit.drawn`.
