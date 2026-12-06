# Handoff

## What changed
- U00-4a: packages/contracts holds the OpenAPI 3.1 contract, generated types, a typed client
  and a mock API, with the first slice: the signed-in user and their saved language, stores,
  store offers and catalogue search.
- `createMockFetch` answers every contract route from seeded sample data with no server, and
  enforces Idempotency-Key on writes like the gateway. `pnpm --filter @chappi/contracts mock`
  serves it over HTTP for web apps.
- `createApi({ mode })` with `apiMode()` is the one switch from mocks to the real API.
- `pnpm typecheck` fails if the generated types drift from the contract.

## Decisions
- U00-4 is split by service, one contract slice per PR, each with handlers, fixtures and tests:
  4a foundation (this PR); 4b sales, verification and redemption; 4c online orders and restock;
  4d wallet, payouts, statements and bills; 4e campaigns and Brand Hub; 4f distributors and
  delivery jobs; 4g fraud, support, field and ops.
- Dependencies needing the owner's approval: openapi-fetch (typed client, runtime) and
  openapi-typescript (type generation, development only).
- Error replies are `{ error, message }`; T03 should adopt the same shape at the gateway.
- `PUT /v1/me/language` is the contract for the language preference in BACKLOG; Identity builds it.

## Open issues
- #19 lands U00-2b to U00-3c on main; this PR is stacked on it.
- react-native-web (#16) and the two contract tools above await approval.

## Next task
- Review U00-4a; then U00-4b sales, verification and redemption.
