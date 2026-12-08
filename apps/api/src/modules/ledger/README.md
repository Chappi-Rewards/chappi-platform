# Ledger

Double-entry books for points, fees, wallets and payouts. The only module that changes balances
(rule 14); others post through its public interface inside their own database transaction.
T04-1 built postings; fee schedules and the fee cap (T04-2) and points (T04-3) follow.

## Public interface (`index.ts`)

- `ledger()` returns the `LedgerService`.
- `post(client, { kind, idempotencyKey, entries, source?, memo?, occurredAt? })`: entries are
  `{ account, amountKobo }`, positive for a debit, negative for a credit, whole kobo, never zero.
  Refused before writing unless there are two or more entries that sum to zero. A repeated
  idempotency key returns the first transaction (`replayed: true`); the same key for a
  different posting is an error. Publishes `ledger.transaction_posted`.
- `reverse(client, { transactionId, reason, idempotencyKey })`: posts the mirror image, once.
- Reads: `balance(db, account)`, `entriesBySource(db, type, id)`, `trialBalance(db)`.
- An account is named by party and purpose (`AccountRef`); it opens the first time it is used.
  Chappi and partner accounts have no owner; revenue accounts name their revenue line.

## Rules held twice

The database (migrations 0006 and 0014) also refuses unbalanced, empty, edited or twice
reversed transactions, and keeps balances by trigger. The module refuses the same mistakes
first, with plain errors.

## Events

`ledger.transaction_posted` with `{ transactionId, kind, sourceType, sourceId }`.
