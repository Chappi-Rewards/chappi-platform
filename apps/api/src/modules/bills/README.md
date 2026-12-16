# Bills and airtime

Airtime, data, electricity and TV (T13, flow 6).

## Public interface (`index.ts`)

- `bills(deps)` returns the Nest module and the service.
  - `partner` is the `BillsPartner` aggregator adapter. The runtime picks it from
    `BILLS_PARTNER`: only `fake` exists until the aggregator's API documentation and keys come,
    and the fake is refused in production. The fake fails for a customer number ending 0000.
  - `cipher` keeps customer numbers and tokens encrypted; `approve` is Identity's
    `approveSpending`; `storeOf` and `roleAt` find the store a merchant acts for; `ledger` is
    the Ledger (`pointsOf`, `spendPoints`, `post`, `feeFor`).

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/bills/billers | shoppers and store staff | Billers and their amount limits, by `kind`. |
| POST /v1/bill-purchases | a shopper with points and the PIN; store staff from the payout | Buys once per `clientPurchaseId` (201, then 200). |
| GET /v1/bill-purchases | the same | The caller's purchases, or the store's, newest first. |

## Rules

- The aggregator is asked first. Points are spent, or the store's payable charged, only for a
  purchase that went through, so a failure needs no refund and shows as `refunded`.
- Points pay the bills float (`partner_float`); a store pays from `merchant_payable`. Chappi's
  1% (`BILLS_COMMISSION_BPS`) is posted to `bills_airtime` revenue against the float.
- Amounts are whole naira within the biller's limits; customer numbers follow the biller's
  format (+234 phone, 11-digit meter, 10-digit smartcard).

## Events

`bill.purchased`, `bill.failed`.
