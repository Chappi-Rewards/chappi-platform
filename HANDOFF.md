# Handoff

## What changed
- T02-1 adds a NestJS shell, fail-closed gateway, Redis rate limiting and transactional idempotency.
- The NFR update fixes rate limits; workspace CI provides PostgreSQL and Redis for integration tests.

## Decisions
- T01 is split into CI and MTN environments/CD; T02 onward may start after T01-1. See DECISIONS.md.
- T02-1: NestJS app shell, gateway middleware, Redis rate limiting and idempotency with stored responses.
- T02-2: transactional outbox relay, retries and dead-letter handling, telemetry, structured logs, health and readiness.
- T02-3: service module stubs, public interfaces, module READMEs and packages/contracts with OpenAPI client generation.
- T02-2 uses the existing per-schema outbox tables, with no new migrations for those tables. Prove a single request/database write/outbox relay trace locally using an in-memory OpenTelemetry exporter.
- Across the parts, verify rollback publishes no event, commit publishes exactly one, repeated idempotency keys do not write twice, all module boundaries pass, and the existing database CI suite remains green.
- Use only the dependencies approved by the project owner; ask before adding any other dependency. Merge only with three green checks; tag `t02-done` after the final part merges.
- `TRUSTED_PROXY_CIDRS` is optional and trusts only explicitly configured proxy networks.
- For each T02 PR, run database and infrastructure workflows manually on the PR head and require both green alongside the workspace PR check.

## Open issues
- T01-2: MTN development, staging and production environments, deployment workflows and migration deployment remain unbuilt.
- Before the T10 gate, staging must prove database failover within 30 seconds, uninterrupted API responses and no committed transaction loss.
- Before the T10 gate, restore the latest committed ledger transaction from staging backups and deploy the hello endpoint through HTTPS edge proxies.
- T01-2 also requires clean plans for all three environments, the local HA test in CI and a passing secret scan.
- T01-2: prove end-to-end traces on staging before the T10 gate; staging does not yet exist.
- Actual merge blocking remains unverified; required status checks are in BACKLOG.md pending GitHub Team.
- T02-1 has no business endpoints; T03 must replace the fail-closed authentication stub. All write handlers must use the gateway transaction.
- Local integration tests are skipped without services; CI runs them with a 75% API line coverage gate.
- Legacy applications remain in place until T02A and are outside the current workspace checks.

## Next task
- Review T02-1 and require workspace plus manual database and infrastructure checks green; after merge start T02-2.
