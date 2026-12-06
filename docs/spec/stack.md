# Stack

Source: operating model tab: Platform and technology; platform specification tab: Tech stack, Build order and team. Copied word for word from the Chappi operating model; change the source document, not this file.

## Platform and technology

The platform is built on one data rule: a product exists once, and each store's price and stock hang off it as an offer. Every service reads from those two records, and every naira that moves is written to one ledger.

&#91;embedded content: Platform layers: 6 players, 6 channels, 1 gateway, 12 services, 6 data stores, 6 partners\]

**Channels.** Six channels share the same services: the shopper app, Chappi for Business (the merchant app), WhatsApp, USSD and SMS, Brand Hub, the Supplier portal and the Ops console.

**Core records**

| Record | Key fields | Owned by |
| --- | --- | --- |
| Product | Product ID, GTIN, brand, name, size, unit, category, photos, status | Chappi catalogue team |
| Store | Store ID, merchant, store type (independent or Chappi Store), location, hours, pickup and delivery settings, plan | Merchant |
| Offer | Store ID, product ID, price, stock count, last confirmed | Merchant, or Chappi Retail for supplied stock |
| Customer | Phone number, name, consent flags, home area | Shopper |
| Sale | Sale ID, customer, store, lines, channel, verification method, status | System |
| Campaign | Brand, products, type, rewards, areas, dates, wallet, FCCPC certificate | Brand, approved by Chappi |
| Ledger entry | Account, amount, direction, source sale or campaign, funder | System |
| Payout | Store, period, gross, fees, bonuses, held amounts, net paid, bank reference | System |

**The engines**

1. **Catalogue engine.** Barcode lookup against the master catalogue, then GS1 Nigeria; starter lists of the 200 most common products per shop type so a new shop is live in under an hour; photo intake for unbarcoded goods with a 24-hour review.
2. **Offer and stock engine.** Stock drops with every verified sale and every order. Offers unconfirmed for 7 days are hidden. Three missed order confirmations hide a store's offers until the merchant does a stock count.
3. **Verification engine.** Issues and checks the shopper's one-time code at the till, matches payment and delivery confirmations online, and marks each sale verified or unverified. Nothing downstream reads an unverified sale.
4. **Rewards ledger.** A double-entry ledger for points, bonuses and fees. Every point carries its funder (merchant or brand) and its expiry. The ledger balances to the funds held by the payment partner every day.
5. **Campaign engine.** Matches campaigns to in-stock offers, applies caps, draws from the brand wallet per verified unit and per verified buyer each day, and stops a campaign when its wallet is empty.
6. **Fraud engine.** Enforces the limits in the operating rules in real time, scores every store's claims against its own history and its neighbours, and queues flagged stores for a field visit.
7. **Payouts engine.** Pays merchants the next day for sales, every day of the week including weekends and public holidays, and weekly for campaign bonuses after the 7-day hold, through the payment partner, with every fee shown before it is charged.
8. **Finance rail.** Sends each merchant's verified sales history, with consent, to the licensed finance partner, which makes and carries the credit. Chappi earns a referral fee and never lends from its own balance sheet. The same rail carries collections at the till and bills and airtime sales through licensed partners, and the offer engine routes restock orders for each catalogue product to its partner distributor.

**Built for the shop floor.** The merchant app runs on a low-cost Android phone, caches the shop and syncs when data returns. The shopper's phone number is their loyalty card, customer record and order contact.

The full build specification, covering every player, channel, service, flow, partner integration and the stack, is in Platform specification.

## Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Backend | TypeScript on Node.js LTS, NestJS modules | One language across backend and web, strict typing, a deep hiring pool in Nigeria |
| API | REST with OpenAPI 3.1; typed clients generated for every app; signed webhooks | Partners and apps work from one contract |
| Main database | PostgreSQL 16 with PostGIS on MTN Cloud: two servers, Lagos AZ 1 and AZ 2, under Patroni, with synchronous replication, automatic failover and encrypted pgBackRest backups with point-in-time recovery to MTN Object Storage; one schema per service | Strong transactions for the ledger, location queries for nearby stock |
| Cache and counters | Redis in the MTN Kubernetes cluster, short-lived data only | One-time codes, rate limits, sessions, buyer-day counting |
| Events | Transactional outbox in each schema, read directly by consumers in Phase 1 (PostgreSQL as the queue, nothing extra to run); Apache Kafka on MTN Cloud from Gate 1 | Simple to start, replayable event history at scale |
| Search | OpenSearch, with synonyms for local product names in English, Pidgin, Yoruba, Hausa and Igbo | Shoppers search the way they speak |
| Analytics | ClickHouse on MTN Cloud, fed from the event stream; dbt for models | Brand Hub results within 5 minutes, sell-out reports across millions of rows |
| Files | MTN Object Storage (S3-compatible), served through the edge proxies | Product images, receipts, audit photos |
| Hosting | MTN Cloud, Lagos (region Nigeria South, AZ 1 and AZ 2): Kubernetes (MTN HA layout) for the API, Redis and the database router; database servers configured with Ansible; Terraform for the infrastructure; separate development, staging and production projects | All data stays in Nigeria, meeting the CBN's localisation rule from 1 January 2027; billed in naira; repeatable environments |
| Identity | Phone and code sign-in built in the Identity service; Keycloak for web single sign-on and multi-factor login | Shoppers need no password; brand and ops users get company login |
| Shopper app | React Native with Expo, one TypeScript codebase for iOS and Android, carried over from the existing app | Working code and brand moments already built, one language across apps and backend |
| Merchant app | React Native with Expo, expo-sqlite, expo-camera, background sync; Kotlin only if the T14 performance test fails | Shared code and team with the shopper app, offline-first, fast barcode scanning |
| Web | Next.js, React, TypeScript, the Chappi design system | Shared components across Brand Hub, Supplier portal and Ops console |
| Maps | Google Maps Platform for maps and geocoding; store pins plus landmark notes | Informal addresses need pins, not street numbers |
| Messaging | WhatsApp Business Cloud API; a Nigerian SMS and USSD aggregator | Reach on every phone |
| Delivery pipeline | GitHub Actions, trunk-based development, feature flags with Unleash, automated database migrations | Small, frequent, reversible releases |
| Monitoring | OpenTelemetry into Grafana, Prometheus, Loki and Tempo running on MTN Cloud; Sentry for app crashes, with personal data stripped before sending | One view of every request from phone to partner |
| Security | Disks encrypted at rest on MTN's encrypted datastore; secrets in ansible-vault and Kubernetes secrets; a firewall on every server that refuses connections unless a rule allows them (MTN's security groups do not yet enforce their rules); Caddy edge proxies with security headers; field-level encryption for personal data | Keys and secrets never sit in code |

## Build order and team

| Period | Built | Live for |
| --- | --- | --- |
| Months 0 to 2 | Identity, Catalogue with GS1 lookup, Offers and stock, Ledger, gateway, monitoring, infrastructure | Internal testing |
| Months 2 to 4 | Chappi for Business, Verification, Notifications, fraud limits, Payments (shop accounts, collections, payouts), Bills and airtime, Ops console | 50 merchants in one neighbourhood |
| Months 4 to 6 | Pickup orders, Supply routing with one distributor per category, Campaigns run by Chappi staff for pilot brands, shopper app updates, statements | 300 merchants, Gate 1 |
| Months 6 to 12 | Delivery, Brand Hub, Supplier portal, promoted listings, Pro plan, sell-out reports, Credit rail, ClickHouse, move to Kafka, WhatsApp and USSD | 2,000 merchants in two cities |
| Months 12 to 18 | Chappi Retail as a supplier, Chappi Stores features (multi-store, shifts, four-wall results), anomaly scoring models | Phase 3 |

**Team for Phase 1:** a head of engineering, four backend engineers (one owning the ledger and payments), two Android engineers, one iOS engineer, one web engineer, one data engineer, one infrastructure engineer, one QA engineer and one product designer, 13 in all. Phase 2 adds two backend, one Android, one web and one data engineer.

**Definition of done for every feature:** its events are published, its ledger effects reconcile, its service levels are monitored, its permissions are tested, and the Ops console can see and correct it without a database query.
