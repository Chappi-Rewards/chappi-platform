# Handoff

## What changed
- U01-1a: what the merchant app needs from the contract before its first screens.
- Sign-in for every app by phone and SMS code: POST /v1/auth/codes (registered phones only) and
  POST /v1/auth/sessions, which returns a bearer token and the user. Both work before signing in.
  In the mock every code is 246810 and the token is that user's mock token.
- A sale may say how the customer paid (paymentMethod: cash, POS or transfer). It is information
  for the shop's books; money taken this way is not in the shop's payout.
- Type check and lint now cover apps/merchant-app, with Expo's CommonJS Metro and Babel config
  files allowed to use require.

## Decisions
- U01-1 was split to stay within 25 files: this contract part, then the app shell and till (U01-1b).

## Open issues
- Hosting: confirm Nobus managed PostgreSQL failover, Lagos-only backups and PostGIS (BACKLOG.md).

## Next task
- U01-1b: the merchant app shell, sign-in, Home and the till.
