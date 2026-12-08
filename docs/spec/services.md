# Services

Source: platform specification tab: How the platform connects, Backend services. Copied word for word from the Chappi operating model; change the source document, not this file.

## How the platform connects

This tab is the build specification for the operating model. Every player reaches Chappi through a channel built for how they work. Every channel calls the same services through one gateway. Every service writes to one set of records and one ledger, and every outside partner connects through a single adapter in the service that owns that relationship. Nothing is built twice and no player sees a different version of the truth.

&#91;embedded content: Platform layers: 6 players, 6 channels, 1 gateway, 12 services, 6 data stores, 6 partners\]

Three rules hold the platform together:

1. **One record, one owner.** Each record (product, offer, sale, campaign, ledger entry) is written by exactly one service. Every other service reads it or reacts to its events.
2. **Every change is an event.** When a service changes a record it publishes an event, written in the same database transaction (the outbox pattern), so no event is lost and none is sent for a change that did not commit.
3. **Money is only moved by the ledger.** No service changes a balance directly. It asks the ledger, which writes balanced entries and instructs the payment partner.

## Backend services

The backend starts as one deployable application split into strict modules, one per service below, each with its own database schema and no shared tables. A module is moved into its own deployment only when its load or release pace demands it. This keeps the first team fast without tangling the code that will later be separated.

| Service | Owns | Does | Publishes |
| --- | --- | --- | --- |
| Identity | Users, staff, roles, devices, consent | Phone and code sign-in, shopper profiles, shopper transaction PINs and fingerprint approval, staff PINs, single sign-on for web users, role checks for every call, consent records, account deletion | user.created, consent.changed |
| Catalogue | Products, brands, categories, brand claims | Barcode lookup against the catalogue then GS1 Nigeria, review queue, duplicate detection, unbarcoded product codes, brand claims and content | product.created, product.updated, product.claimed |
| Offers and stock | Stores, offers, stock movements | Prices and stock per store, store location, offline sync merge, hiding stale offers, low-stock alerts, the Chappi Store flag | offer.changed, stock.low, offer.hidden |
| Orders | Shopping lists, orders, order lines, delivery jobs | Shopping lists matched to nearby offers, checkout from a basket or a list, the 10-minute acceptance timer, handover codes, dispatch to delivery partners, cancellations and refunds | order.placed, order.accepted, order.delivered, order.cancelled |
| Verification | Sales and their proof | Issues single-use sale QR codes and one-time phone codes at the till, checks each claim, matches paid and delivered orders, marks each sale verified or not | sale.verified, sale.unverified |
| Ledger | Accounts, entries, fee schedules, statements | Double-entry bookkeeping for points, fees, bonuses, wallets and payouts; the 2.5% merchant fee cap; payout instructions; daily reconciliation | ledger.posted, payout.due |
| Campaigns | Campaigns, matching, buyer-days | Campaign builder and forecast, matching to in-stock offers, caps, counting verified buyers per day, FCCPC certificate check, stopping at an empty wallet | reward.earned, campaign.exhausted |
| Payments | Shop accounts, collections, payout runs | Adapter to the shop account partner (Payrep): dedicated account per shop, one-time accounts for transfer-paid sales, incoming transfers, payouts, settlement files. Adapter to the wallet bank (Sterling on SeaBaas): campaign wallets, points cash, card checkout, transfers between the two. Terminal adapters, one per POS provider (Payrep and Moniepoint): send a sale total to the merchant's own terminal and receive the amount and method paid | payment.received, payment.terminal\_confirmed, payout.settled |
| Supply routing | Suppliers, supplier offers, restock orders | Routes each restock to the distributor serving that product and area, tracks acceptance and delivery, treats Chappi Retail as one more supplier | restock.placed, restock.delivered |
| Bills and airtime | Bill purchases, float | Adapter to the aggregator, points converted to airtime and data, float monitoring | bill.purchased |
| Fraud and risk | Rules, scores, cases, holds | Real-time limits on every reward, nightly anomaly scoring, case management, hold, release and clawback requests to the ledger | sale.flagged, store.suspended |
| Notifications | Templates, delivery logs | Push, SMS, WhatsApp and USSD sessions, with fallback from one to the next when delivery fails | none |

Two data products run on the data layer rather than as services. **Reporting** builds Brand Hub results, sell-out reports, merchant statements and the operating metrics from the event stream. **Credit rail** packages a merchant's consented sales history for the finance partner and receives repayment schedules, which the ledger deducts from payouts.
