# API

T02-1 provides the NestJS application shell and gateway; there are no business endpoints yet.
Install dependencies from the workspace root, set `DATABASE_URL`, `REDIS_URL` and the identity keys, then run
`pnpm build:api` and `pnpm start:api`. Both services must be reachable at startup.

Callers sign in through the Identity module (src/modules/identity) and send its access token as
`Authorization: Bearer`. Controllers are protected by default; `Public()` permits anonymous
reads, `PublicWrite()` permits an anonymous write (sign-in only), and `Roles(...)` restricts
access to verified callers. Other anonymous writes are rejected. Startup needs the identity
keys and the code sender, and accepts Keycloak tokens for web users when `KEYCLOAK_ISSUER` is
set; see the module README and infra/keycloak. Messages go through the Notifications module;
see its README for the adapter settings. The gateway counts requests in Redis at the fixed limits in
`packages/config/params.ts` and returns 429 with `Retry-After` when exceeded. By default the
network address is the direct peer. Behind edge proxies, set `TRUSTED_PROXY_CIDRS` to a
comma-separated list of their explicitly trusted IP addresses or CIDRs. Invalid entries stop
startup; do not trust networks that include untrusted clients.

The shopper web app at chappi.store/app calls the API from a browser. Set `WEB_APP_ORIGINS` to
its origin (`https://chappi.store`; comma-separate more). Only exact https origins are accepted,
`localhost` aside; with none set, browsers may not call the API at all. Tokens travel in the
Authorization header, so no cookies or credentials are allowed across sites.

Every POST, PUT, PATCH and DELETE requires one `Idempotency-Key` of 8 to 200 characters.
The key is scoped to the verified caller; reusing it for a different request returns 409.
Handlers must perform all PostgreSQL writes through `currentTransaction()` from `src/idempotency.ts`
and write their outbox events on that same client. Responses must be JSON serializable.
The transaction, including the saved response, commits before the response is sent.
Do not perform irreversible external side effects inside a write handler.

For events, `publishEvent` must use the same READ COMMITTED transaction as the business write.
It serializes only the same schema and aggregate; all producers must use it to preserve ordering.
Register each stable subscriber name with `registerSubscriber`; new registrations only receive
subsequent committed events. `replayHistory` explicitly opts into history from a start time.
Use `runRelay` with the schema's subscriber implementations and an abort signal. A subscriber
must do its database changes through the supplied client, without external side effects; processed
IDs and effects commit together. Delivery is at least once, with transactional deduplication.
`resolveDeadLetter` replays or discards a failed delivery; until then later events for that
aggregate and subscriber remain blocked. T02-3 must wire actual subscriber implementations.

The API starts a relay worker for each outbox schema at boot and waits for in-flight deliveries
on shutdown. No business subscribers are registered yet; T02-3 must supply their implementations
to `RelayLifecycle`. `GET /health` reports liveness, while `GET /ready` returns 503 until
PostgreSQL, Redis and every relay worker are running. Readiness is checked on each request.
Logs are JSON with a `traceId` field (null outside a trace). OpenTelemetry instruments HTTP,
PostgreSQL and Redis; configure the SDK's standard OTLP environment variables for an exporter.
The publisher persists W3C trace context alongside each traced event in the same transaction,
so asynchronous relay deliveries continue the originating trace.

`pnpm test` runs unit tests without services. CI sets `API_INTEGRATION_TESTS=1`, applies the
unchanged database baseline and runs integration tests against PostgreSQL and Redis. The
database package remains in `db/`.
