# Handoff

## What changed
- T03-4: web users through Keycloak. infra/keycloak/realm-chappi.json: clients for the ops
  console, Brand Hub and supplier portal (code flow with PKCE), password at level 1 and an
  authenticator code at level 2 (`acr` mfa), the Chappi phone attribute set by admins only.
- The API checks Keycloak tokens (RS256, issuer, client, expiry) against the realm's keys, ties
  a web login to the Chappi account with the same phone once, and answers 401 mfa_required to
  ops and brand admins without the authenticator step.
- Checked locally against Keycloak 26.4.7: realm import, both levels, real tokens accepted.
- T03 Identity is complete (T03-1 to T03-4).

## Decisions
- DECISIONS.md, Identity (T03): the API decides who needs level 2; memberships hold roles.

## Open issues
- The web apps still sign in by phone code; moving them to Keycloak is app work (BACKLOG.md).
- Keycloak on Nobus, identity keys and KEYCLOAK_ISSUER in staging wait for T01-2.
- Real code sending waits for T07.

## Next task
- T07: Notifications (send interface with push, SMS and WhatsApp adapters and fakes, fallback,
  templates, delivery log) and the live SendCode on top of it.
