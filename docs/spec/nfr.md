# Reliability, security and scale

Source: platform specification tab: Reliability, security and scale. Copied word for word from the Chappi operating model; change the source document, not this file.

## Reliability, security and scale

| Target | Value |
| --- | --- |
| Availability of Verification, Ledger and Payments | 99.9% a month |
| Availability of other services | 99.5% a month |
| Sale verification, scan to confirmation, excluding the shopper reading the code | Under 2 seconds at the 95th percentile |
| One-time code delivery | Under 10 seconds at the 95th percentile |
| Search | Under 1 second at the 95th percentile |
| Data loss on failure | None for committed transactions (synchronous replication across two zones); from backups, at most 60 seconds |
| Recovery after failure | Automatic failover within 30 seconds; full restore from backup within 1 hour |
| Peak load the platform is built for | 50 verified sales a second, about 35 times the month 12 evening peak |

**Hosting.** Everything runs on Nobus Cloud in Lagos. The `infra/mtn` package is being rebuilt for Nobus.

- **Edge:** two edge proxies, one in each zone, take HTTPS traffic.
- **Kubernetes:** a cluster runs the API, Redis and the database router.
- **Database:** PostgreSQL runs on two servers of its own, one in each zone, with a third small server as a tie-breaking vote.

The ledger uses Nobus managed PostgreSQL once automatic failover and Lagos-only backups are confirmed on the account; until then the database runs as two servers under Patroni.

The package was tested on a live two-node cluster built from its production configuration:

- every database check passed on it;
- killing the primary promoted the standby in under 30 seconds, with no committed transaction lost;
- the database router followed the new primary without any change to the API;
- a separate database rebuilt from the encrypted backup held the last ledger transaction.

**Security.** Every call is checked against the caller's role. Ops and brand admins log in with multi-factor authentication. Every action by a person is written to an audit log that cannot be edited. The gateway limits each signed-in user to 120 requests a minute and each network address without a sign-in to 30 requests a minute, counted in Redis over a 60-second window; a caller over the limit gets HTTP 429 with a Retry-After header. Sign-in codes have their own tighter limits per phone and per device. Events are delivered from each service's outbox at least once to every subscriber, in order for each record. A failed delivery is retried up to 10 attempts in total: the first retry after 5 seconds, each delay doubling, no delay longer than 10 minutes, and each delay varied by up to 20% so retries do not arrive together. That covers about 30 minutes of a subscriber being down. An event that fails all 10 attempts is set aside for the operations team, which is alerted at once and can replay or discard it. Card data never touches Chappi's systems; the payment partner handles it. An outside firm tests the platform before launch and every six months after.

**Privacy.** Phone numbers and names are encrypted in the database and replaced by tokens in analytics. Brands only see groups of 20 shoppers or more. Consent is recorded per purpose, and access and deletion requests are handled through the Ops console within the period the Nigeria Data Protection Act sets. All personal and financial data is stored and processed in Nigeria, on Nobus Cloud in Lagos, meeting the CBN rule that payment transaction data stay in Nigeria from 1 January 2027. Services outside Nigeria (crash reporting, maps) receive no personal or financial data.

**Offline.** The merchant app keeps a full copy of its shop's offers and up to 7 days of unsynced sales. Each sale gets an ID on the phone, so a sale synced twice is recorded once.

**Accessibility.** Every animation respects the phone's reduced-motion setting, as the current app already does, and text scales with the phone's font size.
