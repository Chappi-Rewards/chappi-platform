# Chappi platform database

PostgreSQL 16 with PostGIS. One schema per service, 94 tables, every money and verification rule from the operating model enforced inside the database as well as in the application. This folder becomes `apps/api/db/` in the platform repository.

```
chappi-db/
  migrations/        numbered SQL files, applied once each, in order
  migrate.sh         applies new migrations; refuses if an applied file was changed
  tests/
    invariants.sql   53 checks that the database enforces the model's rules
    concurrency.sh   20 simultaneous point spends against one balance
    run.sh           fresh database, all migrations, all checks, then drops it
  tools/            Node.js runners for any OS: migrate.mjs, test.mjs
  MANIFEST.sha256    checksum of every file, to confirm the copy is the one tested
```

## Bringing it into the repository

Unzip the whole folder into `apps/api/db/` and commit it as it is. Do not attach or copy files one at a time: migrations are applied by file name and checksum, so a renamed or swapped file breaks the history. After unzipping, check that `migrations/` holds 0001 to 0014 and that `tests/run.sh` passes.

This schema is the target, not a drop-in for the current app's backend. The current backend uses bigint IDs and its own tables. T02A maps every existing table to a module here, and T10A moves balances across: old points convert at 10 to 1, rounded up per shopper to a whole point, posted as opening entries funded from the launch budget. The current app's conversion, which keeps fractions such as 10.15 points, must change to round up (10.15 becomes 11) before T10A runs.

## Run it

Any machine, including Windows (needs Node.js 20 or later):

```bash
cd tools && npm install
DATABASE_URL=postgres://user:pass@host:5432/chappi node migrate.mjs
ADMIN_URL=postgres://admin:pass@host:5432/postgres node test.mjs
```

On Windows PowerShell, set the variables with `$env:ADMIN_URL='postgres://...'` before `node test.mjs`.

`node test.mjs` builds a throwaway database, applies every migration twice (the second run must apply nothing), runs all 53 invariant checks and the simultaneous-spend test, prints PASS or FAIL for each, then drops the database. It exits non-zero if anything fails. The `.sh` scripts do the same on macOS and Linux.

The server needs PostgreSQL 16 or later with PostGIS. On Windows, add PostGIS through Stack Builder, which comes with the PostgreSQL installer. pgcrypto, citext and btree_gist ship with PostgreSQL itself.

`MANIFEST.sha256` lists a checksum for every file. Check it after unzipping, so you know the files are the ones that were tested.

`tests/run.sh` must pass in CI on every pull request that touches this folder.

## Conventions

| Rule | How |
|---|---|
| IDs | `platform.uuid_v7()`: time-ordered UUIDs, so new rows land at the end of each index. Sales use the ID made on the phone, so a resend is the same sale. |
| Money | `bigint` kobo everywhere. 1 point = N1 = 100 kobo. No `numeric` or `float` for money. |
| Statuses | `text` with a `CHECK` list, not enum types. Adding a status is a one-line migration. |
| Ownership | Foreign keys only inside a schema. A column pointing at another service is a plain `uuid` with a comment naming the table, so any service can move to its own database later. |
| Events | Every publishing schema has its own `outbox`, written in the same transaction as the change. |
| Personal data | Phone numbers, names, bank accounts and meter numbers are encrypted by the application (`*_enc`), with a keyed hash (`*_hash`) for lookups. The database never holds them in plain text. |
| History | Ledger entries and transactions, consents, stock movements, case evidence, credit data shares and the audit log are append-only: triggers refuse updates and deletes, and the service roles have no update or delete permission on them. |
| Changes | Never edit an applied migration. Add a new numbered file. `migrate.sh` stops if an applied file's checksum changes. |
| Values | Fees and limits live in `packages/config/params.ts`. The database repeats the locked rules (fee cap, QR lifetime, 10-minute window, N120 minimum, switch-on conditions) as constraints, as a second line of defence. Changing one of those rules is a migration and a params change in the same pull request. |

## Schemas

| Schema | Service | Tables |
|---|---|---|
| `identity` | Identity | users, shopper_profiles, devices, memberships, transaction_pins, consents (+ current_consents view), refresh_tokens, deletion_requests |
| `catalogue` | Catalogue | brands, categories, products, product_images, product_submissions, brand_claims, synonyms, starter_lists, starter_list_items |
| `offers` | Offers and stock | stores, store_hours, offers, stock_movements, sync_batches, store_shifts, store_daily_results |
| `verification` | Verification | sales, sale_lines, sale_qr, phone_code_attempts |
| `ledger` | Ledger | accounts, fee_schedules, transactions, entries, balances, point_lots, point_lot_consumptions, merchant_fee_months, statements, points_gap_checks (+ points_outstanding view; functions spend_points, expire_points) |
| `campaigns` | Campaigns | campaigns, campaign_products, campaign_areas, campaign_stores, buyer_days, rewards |
| `payments` | Payments | shop_accounts, collections, checkouts, payout_accounts, payout_runs, payout_lines, settlement_files, settlement_lines, reconciliation_breaks |
| `orders` | Orders | shopping_lists, shopping_list_lines, orders, order_lines, delivery_jobs |
| `supply` | Supply routing | suppliers, supplier_areas, supplier_offers, restock_orders, restock_lines, category_supply_status |
| `bills` | Bills and airtime | purchases, float_snapshots |
| `risk` | Fraud and risk | sale_checks, store_baselines, cases, case_evidence, store_scores, audit_visits |
| `notify` | Notifications | templates, messages, deliveries |
| `credit` | Credit rail | applications, data_shares, repayments |
| `reference` | Shared, read-only | areas (states to neighbourhoods, with PostGIS boundaries), public_holidays |
| `audit` | Shared, insert-only | audit_log |
| `gateway` | API gateway | idempotency_keys |
| `platform` | Helpers | uuid_v7, set_updated_at, forbid_change, lagos_date, create_outbox, schema_migrations |

## Rules the database itself enforces

Each is proved by a check in `tests/invariants.sql`.

- **Ledger.** A transaction whose entries do not sum to zero is refused at commit. Entries and transactions cannot be edited or deleted. An idempotency key posts once. A transaction is reversed at most once. Two versions of one fee schedule cannot overlap in time. Running balances are kept by trigger.
- **Fee cap.** A merchant's fees in a month cannot exceed 2.5% of its Chappi sales.
- **Empty and partial transactions.** A transaction with no entries, or one entry, is refused at commit. A reversal must leave every account it touches exactly where it was before the original.
- **Points.** Points are whole numbers (1 point = N1 = 100 kobo). Every point sits in a lot with its funder (merchant, brand or Chappi launch budget) and an expiry date. A new lot must equal the credit to the shopper's points account in the same transaction. A lot's balance changes only through a consumption record, never by direct edit, and the points consumed in a transaction must equal the debits to those points accounts.
- **Spending.** `ledger.spend_points(shopper, points, transaction)` takes points soonest-expiring first, locks each lot it takes, and refuses an overspend. Twenty simultaneous spends of 10 against a balance of 100 let exactly ten through (`tests/concurrency.sh`).
- **Expiry.** `ledger.expire_points()` returns expired points to whoever funded them: brand points to the brand wallet as campaign credit, merchant points to the merchant, launch points to the launch budget. Chappi keeps no expired points as revenue. The run is safe to repeat.
- **Reconciliation.** `payments.match_settlement(file)` matches an imported bank settlement file against collections and payouts and records every break: in the file but not in Chappi's records, in Chappi's records but not in the file, or the same reference with a different amount. Safe to run twice. Fetching the file from the bank is the application's job (T11).
- **Sales.** A sale moves only open to verified or unverified, and verified to reversed. Its total must equal its lines. Lines freeze once the sale leaves open. A sale ID resent from an offline phone is recorded once.
- **Sale QR.** Lives at most 15 minutes, is claimed once, and cannot be altered or deleted.
- **Stock.** Changes only through movements, and never goes below zero.
- **Stores.** Merchant points rate stays between 0.5% and 5%. Shifts and four-wall results exist only for Chappi Stores.
- **Campaigns.** Cannot be scheduled or go live without an FCCPC certificate and a wallet. Rewards must reach N120 per expected buyer-day. The N80 buyer fee is charged once per shopper, per campaign, per Lagos day.
- **Orders.** The acceptance window is exactly 10 minutes.
- **Supply.** No routing fee on an order that was not delivered. Chappi Retail cannot switch on in a category and city unless all four conditions hold.
- **Identity.** Every user has a phone or a web login. Roles must match the organisation type. Consent history cannot be edited.
- **Payments.** Shop accounts are held only at the bank partners running Peerless SeaBaas (Sterling Bank, The Alternative Bank).
- **Access.** Each service role sees only its own schema. Analysts cannot read identity data. Even the ledger role cannot update entries.

## Roles

`svc_<service>` group roles own access to one schema each. `chappi_api` is a member of all of them while the backend is one application. `chappi_readonly` is for analysts and reporting, with no access to identity or the idempotency store. Login users and passwords are created by Terraform and Secrets Manager, never in migrations.

## What is not in Postgres

One-time phone codes and rate-limit counters live in Redis. Search runs on OpenSearch, built from catalogue events. Brand Hub results and sell-out reports run on ClickHouse, fed from the outbox events. Images and documents live in S3.
