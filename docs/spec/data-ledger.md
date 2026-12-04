# Data model and ledger

Source: platform specification tab: Data model and the ledger. Copied word for word from the Chappi operating model; change the source document, not this file.

## Data model and the ledger

The main tab lists the core records: product, store, offer, customer, sale, campaign, ledger entry and payout. The full model adds these:

| Record | Key fields | Owned by |
| --- | --- | --- |
| Staff member | Store, role, PIN hash, device | Identity |
| Consent | Customer, purpose, granted or withdrawn, time | Identity |
| Brand claim | Brand, product, approved by, valid until | Catalogue |
| Supplier | Company, categories, areas served, payout account | Supply routing |
| Supplier offer | Supplier, product, price, minimum order, area | Supply routing |
| Restock order | Store, supplier, lines, status, delivery window, confirmation | Supply routing |
| Order | Customer, store, lines, payment, handover code, delivery job, status | Orders |
| Collection | Store, amount, payer reference, linked sale | Payments |
| Bill purchase | Buyer, type, amount, aggregator reference, status | Bills and airtime |
| Buyer-day | Campaign, customer, date, units | Campaigns |
| Fee schedule | Line, rate, cap, version, valid from | Ledger |
| Statement | Party, period, lines, totals | Ledger |
| Case | Store or customer, flags, evidence, decision, reviewer | Fraud and risk |
| Store shift | Chappi Store, opened, closed, cash counted, variance | Offers and stock |
| Shopping list | Customer, lines (product, quantity), preferred store, last matched prices | Orders |
| Sale QR | Sale, store, signature, expires at, claimed by, claimed at | Verification |
| Transaction PIN | Customer, PIN hash, failed attempts, locked until, fingerprint enabled | Identity |

**Ledger rules.**

1. Every amount is stored as a whole number of kobo, never as a decimal.
2. Every posting has equal debits and credits, or it is rejected.
3. Entries are never edited or deleted. A correction is a reversing entry that cites the original.
4. Every entry cites the event that caused it, its idempotency key and the fee schedule version it used.
5. Each party has its own accounts: shopper points by funder, merchant payable, brand wallet, distributor payable, partner floats, and one revenue account per revenue line.
6. Points outstanding always equal the funded cash held for them by the payment partner. The ledger checks this every hour and pages finance on any gap.
7. The merchant fee cap is enforced at posting: once a merchant's fees for the month reach 2.5% of its Chappi sales, further fees post to a cap rebate account and are not charged.

**The database.** PostgreSQL 16 with PostGIS, built as numbered migrations in `apps/api/db`. There are 16 schemas: one per service, plus shared reference data, the audit log and the gateway's idempotency store. Together they hold 94 tables.

Foreign keys exist only inside a schema; a link to another service's record is a plain ID, so any service can later move to its own database. Every publishing schema has its own outbox. Money is whole kobo, and IDs are time-ordered.

The database enforces the model's rules itself, as a second line of defence behind the application:

- **Ledger:** an unbalanced or edited ledger transaction is refused, and a transaction can be reversed once only.
- **Fees:** a merchant's fees above the 2.5% cap are refused.
- **Sales:** a sale QR older than 15 minutes, or claimed twice, is refused. So is a sale whose lines do not add up.
- **Stock:** stock can never go below zero.
- **Campaigns:** a campaign cannot go live without an FCCPC certificate. A second ₦80 buyer fee for the same shopper, campaign and day is refused.
- **Supply:** a routing fee on an undelivered order is refused. Chappi Retail cannot switch on without all four conditions.
- **Access:** each service's database role can read only its own schema, and analysts never see identity data.

53 automated checks and a simultaneous-spend test prove each rule on a fresh database and must pass in CI.
