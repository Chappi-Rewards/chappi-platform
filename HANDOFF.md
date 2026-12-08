# Handoff

## What changed
- T03-1: the Identity module (apps/api/src/modules/identity) with phone sign-in: codes in
  Redis (5 minutes, 5 tries, limits per phone and per device), a new phone becomes a shopper
  (user.created), signed 15-minute access tokens, 30-day single-use refresh tokens, sign-out,
  GET /v1/me and PUT /v1/me/language.
- The gateway uses Identity's tokens; PublicWrite() lets sign-in write without a caller.
- Phone numbers are stored only encrypted; migration 0017 adds the user's language.
- Contract: refreshSession, signOut, Session.expiresIn and refreshToken, 429 on code requests.

## Decisions
- See DECISIONS.md, Identity (T03): split, no 404 for unknown phones, self-signed tokens,
  adapter choice only at startup.

## Open issues
- The API now needs IDENTITY_FIELD_KEY, IDENTITY_LOOKUP_KEY and IDENTITY_TOKEN_KEY to start;
  staging needs them in its secrets (T01-2).
- Codes are not sent for real until T07; the fake keeps them in memory.
- Roles field_supervisor and city_manager have no membership role yet (T03-2).

## Next task
- T03-2: staff with roles and a 4-digit PIN on a registered device, and a test of every role
  pair against owner-only endpoints.
