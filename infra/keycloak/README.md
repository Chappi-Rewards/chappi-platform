# Keycloak

`realm-chappi.json` is the realm for web users: the ops console, Brand Hub and the supplier
portal. Shoppers, merchants, staff and the field team sign in by phone through the Identity
module and never use Keycloak.

## Import

Keycloak 26 imports the file at start with `--import-realm`, replacing these from the
environment: `OPS_CONSOLE_URL`, `BRAND_HUB_URL`, `SUPPLIER_PORTAL_URL` (each app's origin, no
trailing slash). The API then needs `KEYCLOAK_ISSUER` set to the realm's URL, such as
`https://<auth host>/realms/chappi`; `KEYCLOAK_CLIENTS` defaults to the three clients. Running it
on Nobus with a database belongs to T01-2.

## How sign-in works

- Each app uses the code flow with PKCE. No passwords pass through the apps.
- Level 1 is the password; level 2 adds a code from an authenticator app (TOTP). The token's
  `acr` says `password` or `mfa`. The ops console always asks for `acr_values=mfa`. Brand Hub
  asks for it again when the API answers `401 mfa_required`.
- The API refuses any token without `mfa` for a person with an ops membership or a brand_admin
  membership, whatever the app asked for.
- A person without an authenticator yet is asked to set one up the first time level 2 is asked.

## Adding a web user

1. The person needs a Chappi account with the right membership (their phone, as for any user).
2. In Keycloak, create the user with their work email and set **Chappi phone** to the same
   number, `+234` and 10 digits. Only an admin can set or change it.
3. Their first sign-in ties the Keycloak login to that Chappi account for good.

Checked on 2026-12-08 against Keycloak 26.4.7: import, both levels, the phone claim, and the
API accepting the real tokens.
