# Ledger

Double-entry books for points, fees, wallets and payouts. The only module that changes balances
(rule 14); others post through its public interface inside their own database transaction.
T04-1 built postings, T04-2 fee schedules and the merchant fee cap, T04-3 points.

## Public interface (`index.ts`)

- `ledger()` returns the `LedgerService`.
- `post(client, { kind, idempotencyKey, entries, source?, memo?, occurredAt? })`: entries are
  `{ account, amountKobo }`, positive for a debit, negative for a credit, whole kobo, never zero.
  Refused before writing unless there are two or more entries that sum to zero. A repeated
  idempotency key returns the first transaction (`replayed: true`); the same key for a
  different posting is an error. Publishes `ledger.transaction_posted`.
- `reverse(client, { transactionId, reason, idempotencyKey })`: posts the mirror image, once.
- Reads: `balance(db, account)`, `entriesBySource(db, type, id)`, `trialBalance(db)`.
- Fees: `syncFeeSchedules(client, at)` opens a new version for any line whose price differs
  from params.ts (`FEE_PARAMS`); the API runs it at startup. `feeSchedule(db, line, at)` and
  `feeFor(db, line, baseKobo, at)`: rates round down to whole kobo.
- Merchant fee cap: `recordMerchantSales(client, storeId, kobo, at)` adds Chappi sales to the
  merchant's Lagos month; `chargeMerchantFee(client, { storeId, line, baseKobo, idempotencyKey })`
  charges up to 2.5% of that month's sales and posts the rest to the cap rebate account. Revenue
  takes the whole fee; every entry cites the schedule version. `merchantMonth(db, storeId, at)`
  gives sales, charged, rebated and the cap.
- Points (whole points, 1 point = 100 kobo, which the database functions assume):
  `issuePoints(client, { shopperId, points, funder, idempotencyKey })` debits the funder (a
  merchant's payable, a brand's wallet or the launch budget), credits the shopper's points
  account for that funder, and adds a lot expiring after `POINT_EXPIRY_MONTHS`.
  `spendPoints(client, { shopperId, points, idempotencyKey, to })` goes only through
  `ledger.spend_points`: soonest-expiring first, lots locked, an overspend refused. Each funder's
  points account is debited for what it gave; `to` is credited. `expirePoints(client, asOf)`
  calls `ledger.expire_points`, which returns each lot to its funder. `pointsOf(db, shopperId)`.
- `checkPointsGap(client, fundedCashKobo)` records points outstanding against the funded cash
  the payment partner holds and publishes `ledger.points_gap` on any difference.
- `rewards({ ledger, rates, stores, receipts })` posts rewards on verified sales (T10). Its
  subscriber `ledger.risk` runs after Fraud's check (`sale.cleared` or `sale.flagged`): the
  shopper gets the store's own points (its rate, 0.5% to 5%, whole points rounded down), paid
  from the store's merchant payable, and the store pays the 0.5% rewards fee on the sale, both
  citing the sale. A receipt is queued with the points earned and the balance. A small sale
  whose points round to nothing earns none and pays no fee, but counts towards the fee cap.
- Each sale posts once (`ledger.sale_rewards`). `sale.reversed` (subscriber
  `ledger.verification`) and a fraud case's claw-back undo it once: unspent points go back to
  the store (points already spent stay spent), the fee is refunded and the month's cap figures
  restored. A sale reversed before it posted never posts.
- Route: `GET /v1/me/points` (shopper) gives `{ points, valueKobo }`.
- Route: `GET /v1/me/points/history` (shopper): what moved the shopper's points, newest first,
  one line per transaction with its points, kind, an English description and the store on the
  other side when there is one (`service.pointsHistory`).
- `CheckIns`: the shopper's daily check-in, one per Lagos day (`lagosDay`, UTC+1). It earns 1
  point, or 2 once the streak passes `CHECK_IN_STREAK_DAYS`; a missed day resets the streak.
  Points are funded by Chappi's engagement budget (`chappi_engagement` funder,
  `engagement_budget` account), recorded in `ledger.check_ins` (migration 0029).
  Routes: `GET /v1/me/check-ins` and `POST /v1/me/check-ins` (201, or 409 `already_checked_in`).
- An account is named by party and purpose (`AccountRef`); it opens the first time it is used.
  Chappi and partner accounts have no owner; revenue accounts name their revenue line.

## Rules held twice

The database (migrations 0006 and 0014) also refuses unbalanced, empty, edited or twice
reversed transactions, and keeps balances by trigger. The module refuses the same mistakes
first, with plain errors.

## Events

`ledger.transaction_posted` with `{ transactionId, kind, sourceType, sourceId }`;
`ledger.points_gap` with `{ checkId, gapKobo, outstandingKobo, fundedCashKobo }`.
