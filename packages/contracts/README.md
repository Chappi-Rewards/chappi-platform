# Contracts

`openapi.json` is the one API contract every channel uses (OpenAPI 3.1). Money is integer kobo,
rates are basis points, IDs are strings and times are ISO 8601 in UTC. Every write takes an
`Idempotency-Key` header. The contract grows by slice; see HANDOFF.md for the order.

## Types and client

- `src/schema.d.ts` is generated from the contract: run `pnpm --filter @chappi/contracts generate`
  after any change. `pnpm typecheck` fails if it is out of date.
- `createApi({ mode })` from `src/client.ts` returns a typed client (openapi-fetch). Writes get an
  `Idempotency-Key` automatically; pass your own when retrying, so a repeat is recognised. A
  `token` function adds the bearer token.
- `apiMode(value)` is the one switch between `mock` and `live`; apps read it from their
  configuration. Nothing else changes when an app moves to the real API.

## Mock API

`createMockFetch()` answers every route in the contract from seeded sample data, in memory and
with no server, so it runs inside tests, web apps and phones alike. It behaves like the gateway
on writes: a missing key is refused, a repeated key returns the first reply, and a key reused for
a different request returns 409. `pnpm --filter @chappi/contracts mock` serves the same mock over
HTTP on port 4010 (`MOCK_API_PORT`).

Sample data lives in `src/mock/fixtures.ts`: Alhaji Musa Stores in Nyanya (Abuja), Barka
Provisions in Kawo (Kaduna) and Dala Mini Mart in Sabon Gari (Kano), with invented products whose
barcodes sit in the GS1 restricted range, so they can never match a real product.

## Adding a route

1. Add the path to `openapi.json` and run `generate`.
2. Add its handler in `src/mock/router.ts` and an example request in `src/contracts.test.ts`.
   The test fails until both exist, and checks every reply against the contract.
