# Handoff

## What changed
- Added pull request workspace checks: frozen install, lint, typecheck, tests and dependency boundaries.
- Existing infrastructure and database checks remain separate.
- The deliberate failing test produced a failed CI check; it was removed for the passing run.

## Decisions
- T01 is split into CI and MTN environments/CD; T02 onward may start after T01-1.

## Open issues
- T01-2: MTN development, staging and production environments, deployment workflows and migration deployment remain unbuilt.
- Before the T10 gate, staging must prove database failover within 30 seconds, uninterrupted API responses and no committed transaction loss.
- Before the T10 gate, restore the latest committed ledger transaction from staging backups and deploy the hello endpoint through HTTPS edge proxies.
- T01-2 also requires clean plans for all three environments, the local HA test in CI and a passing secret scan.
- Actual merge blocking is unverified: branch protection and rules APIs returned HTTP 403 requesting an account upgrade or public repository.
- Legacy applications remain in place until T02A and are outside the current workspace checks.

## Next task
- Review T01-1 CI and resolve required-check enforcement; after merge, T02 may start.
