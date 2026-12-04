# Handoff

## What changed
- T02-2b starts relay workers with the API, drains them at shutdown, and adds readiness, JSON logs and tracing.
- Migration 0016 persists trace context alongside events; existing outboxes and migrations are unchanged.

## Decisions
- T01 is split into CI and MTN environments/CD; T02 onward may start after T01-1. See DECISIONS.md.
- T02-2a: migration, subscriber registration, publisher, relay, retries, deduplication and dead-letter replay/discard.
- T02-2b: end-to-end OpenTelemetry tracing, metrics, structured logs, health and readiness.
- T02-2a keeps outboxes unchanged, adds migration 0015 and CI invariant checks; verify rollback, concurrent relays, per-aggregate commit ordering, independent aggregates and dead-letter isolation.
- Publishers take a transaction advisory lock per schema and aggregate before generating an ordered UUIDv7; deliveries are tracked per event and subscriber, including late commits.
- New PostgreSQL subscriber registrations receive only later commits; historical replay requires an explicit start time. A dead letter blocks that aggregate and subscriber until replay or discard.
- T02-2b proves one request/database write/relay trace with an in-memory exporter; staging tracing stays open for T01-2. Plan trace context persistence without changing applied migrations.
- Use only the dependencies approved by the project owner; ask before adding any other dependency. Merge only with three green checks; tag `t02-done` after the final part merges.
- For each T02 PR, require workspace, database and infrastructure checks green on the PR head.

## Open issues
- T01-2: MTN development, staging and production environments, deployment workflows and migration deployment remain unbuilt.
- Before the T10 gate, staging must prove database failover within 30 seconds, uninterrupted API responses and no committed transaction loss.
- Before the T10 gate, restore the latest committed ledger transaction from staging backups and deploy the hello endpoint through HTTPS edge proxies.
- T01-2 also requires clean plans for all three environments, the local HA test in CI and a passing secret scan.
- T01-2: prove end-to-end traces on staging before the T10 gate; staging does not yet exist.
- Actual merge blocking remains unverified; required status checks are in BACKLOG.md pending GitHub Team.
- T03 must replace fail-closed authentication. Write handlers use the gateway transaction.
- T02-3 must wire actual subscriber implementations into the running relay; handlers must use the supplied transaction.
- Legacy applications remain in place until T02A and are outside the current workspace checks.

## Next task
- Review T02-2b; after merge start T02-3. Require three green checks and coverage; tag only after T02-3 merges.
