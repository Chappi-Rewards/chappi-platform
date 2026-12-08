# Handoff

## What changed
- T03-3: the shopper's own account in the Identity module. Profile (name encrypted, home area
  from reference.areas), 4-digit transaction PIN (set, change with the current one, 5 wrong
  tries lock it for 30 minutes), fingerprint switch (on needs the PIN), consent per purpose kept
  as history (consent.changed), and access or deletion requests (user.deletion_requested).
- `account.approveSpending()` in Identity's public interface for the modules that spend points.
- Migration 0019: data requests by kind, one open of each; consent policy version length.
- Contract: 6 routes, Me.homeAreaId, mock handlers and examples.

## Decisions
- DECISIONS.md, Identity (T03): shopper routes need the shopper role; wrong PINs counted
  outside the request's transaction; fingerprint is a checked setting for now.

## Open issues
- Reference data has only Lagos; Chappi's cities and areas need adding (BACKLOG.md).
- Ops handling of data requests and deletions is not built (BACKLOG.md).
- Still open: identity keys in staging secrets (T01-2); real code sending (T07).

## Next task
- T03-4: Keycloak realm for web users, with multi-factor login for ops and brand admins.
