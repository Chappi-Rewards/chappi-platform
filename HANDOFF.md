# Handoff

## What changed
- T03-2: shop staff and shop devices in the Identity module. The owner registers a shop
  device (secret shown once), adds cashiers and store managers with a 4-digit PIN, resets a
  PIN and removes staff. Staff pick their name on the device and sign in with the PIN; 5 wrong
  PINs lock for 30 minutes. A staff session acts only for its store, as merchant_staff.
- Migration 0018: field supervisor and city manager roles, staff PIN rules and shop devices,
  with database checks.
- `staff.storeRole()` in Identity's public interface for store-scoped checks in later modules.
- Contract: 8 staff and device routes, with mock handlers; ops_catalogue joins the roles.
- A test runs every role against every owner-only route.

## Decisions
- DECISIONS.md, Identity (T03): staff sessions, PIN storage, owner-only staff routes.

## Open issues
- The merchant app has no staff or shop-device screens yet (BACKLOG.md).
- Still from T03-1: identity keys in staging secrets (T01-2); codes sent for real in T07.

## Next task
- T03-3: shopper profile (name, home area), transaction PIN with fingerprint option, consent
  records per purpose, account deletion request.
