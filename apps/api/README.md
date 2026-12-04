# API

T02-1 provides the NestJS application shell and gateway; there are no business endpoints yet.
Install dependencies from the workspace root, set `DATABASE_URL` and `REDIS_URL`, then run
`pnpm build:api` and `pnpm start:api`. Both services must be reachable at startup.

Authentication is deliberately fail-closed until T03. Controllers are protected by default;
`Public()` permits anonymous reads, and `Roles(...)` restricts access to verified callers.
Anonymous writes are rejected. The gateway counts requests in Redis at the fixed limits in
`packages/config/params.ts` and returns 429 with `Retry-After` when exceeded. By default the
network address is the direct peer. Behind edge proxies, set `TRUSTED_PROXY_CIDRS` to a
comma-separated list of their explicitly trusted IP addresses or CIDRs. Invalid entries stop
startup; do not trust networks that include untrusted clients.

Every POST, PUT, PATCH and DELETE requires one `Idempotency-Key` of 8 to 200 characters.
The key is scoped to the verified caller; reusing it for a different request returns 409.
Handlers must perform all PostgreSQL writes through `currentTransaction()` from `src/idempotency.ts`
and write their outbox events on that same client. Responses must be JSON serializable.
The transaction, including the saved response, commits before the response is sent.
Do not perform irreversible external side effects inside a write handler.

`pnpm test` runs unit tests without services. CI sets `API_INTEGRATION_TESTS=1`, applies the
unchanged database baseline and runs integration tests against PostgreSQL and Redis. The
database package remains in `db/`.
