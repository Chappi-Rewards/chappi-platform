# Handoff

## What changed
- Applied the supplied specification update, added missing shared parameters and tests, and documented intentional database repetitions.
- Added key-file ignore patterns and main-branch push triggers for database and infrastructure checks.

## Decisions
- T01 is split into CI and MTN environments/CD; T02 onward may start after T01-1. See DECISIONS.md.

## Open issues
- T01-2: MTN development, staging and production environments, deployment workflows and migration deployment remain unbuilt.
- Before the T10 gate, staging must prove database failover within 30 seconds, uninterrupted API responses and no committed transaction loss.
- Before the T10 gate, restore the latest committed ledger transaction from staging backups and deploy the hello endpoint through HTTPS edge proxies.
- T01-2 also requires clean plans for all three environments, the local HA test in CI and a passing secret scan.
- Actual merge blocking remains unverified; required status checks are in BACKLOG.md pending GitHub Team.
- Legacy applications remain in place until T02A and are outside the current workspace checks.

## Next task
- Review and merge T00 audit fixes; then T02 may start.
