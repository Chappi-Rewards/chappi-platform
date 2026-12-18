# Handoff

## What changed (T22 to T27, staging, web builds)
- T22 campaigns: brand wallets funded through the payments callback, holdouts, pilot rules.
- T11b store money: wallet, statements, payout account, payout runs with two approvals.
- T15 restock routing (supply module), T16 credit rail (fake Sterling partner), T17 field, T18 ops.
- T26 Brand Hub, pilot scope: overview, campaigns, 4-step builder, wallet, catalogue claims.
- T27 Supplier portal: Orders, Deliveries (new dispatch route), Money, Shops with demand, More.
- All 154 contract routes now have an API.
- Staging on Render (blueprint chappi-staging, free plans): API, Postgres, Redis, demo data.
- Every app builds as a static page against staging; the website serves them at
  /app, /merchant, /field, /brands, /ops and /distributor (noindex).

## Decisions
- Testers sign in with STAGING_TEST_PHONES and STAGING_TEST_CODE; refused in production.
- Demo roles: owner ...0003, brand ...0004, distributor ...0005, field ...0006, ops ...0007.
- Ops and distributor item pages take ?id= so they export statically.
- Merchant and field web builds keep saved work in browser storage; phones keep SQLite.

## Open issues
- Live adapters: Payrep, Sterling (SeaBaas), SMS (Termii or Africa's Talking).
- Move staging to Nobus when the account is live; free Render sleeps when idle.
- Expo store builds wait on EXPO_TOKEN, the project ID and the keystore upload.
- Brand Hub remainder and the distributor team, disputes and statement PDF are in BACKLOG.md.

## Next task
- T23 Pilot readiness (Gate 1), then the Nobus move.
