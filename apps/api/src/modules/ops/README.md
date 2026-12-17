# Ops console

The Ops console's people screens: merchants, shoppers, data requests, the audit log and the
settings in force. Fraud cases, payout runs, support, field and catalogue review live in their
own modules.

## Public interface (`index.ts`)

- `ops(deps)` returns the Nest module and the service. Dependencies: `people` (Identity: card,
  phone lookup, staff counts, app uses), `requests` (Identity account: data requests),
  `stores` (Offers: ops lists, status), `money` (Ledger month figures), `pointsOf`,
  `creditOwed` (Credit rail) and `openCases` (Fraud).

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/ops/merchants, /{storeId} | ops, city managers | By name (`q`) and city; profile with month fees and cap, credit owed, open cases, notes. |
| POST /v1/ops/merchants/{storeId}/notes | ops | Kept as written; audited. |
| POST /v1/ops/merchants/{storeId}/status | ops_fraud, ops_admin | Suspend or reinstate with a note; audited with before and after. |
| GET /v1/ops/shoppers?phone= | ops | By the phone the shopper gives (0 or +234). |
| GET /v1/ops/data-requests, POST .../{id}/complete | ops_support, ops_admin | Open first; completing needs a note; audited. |
| GET /v1/ops/audit-log | ops_admin | Newest first. |
| GET /v1/ops/settings | ops | Every value in params.ts and the people in each role. |

## Data

Migration 0039: `ops.merchant_notes` (append-only) and `ops.outbox` (`merchant.noted`).
