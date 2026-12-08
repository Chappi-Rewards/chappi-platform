# Identity

Who is calling, and as what. T03-1 built phone sign-in, T03-2 shop staff and shop devices,
T03-3 the shopper's profile, transaction PIN, consent and data requests, T03-4 web users
through Keycloak (infra/keycloak).

## Public interface (`index.ts`)

- `identity({ pool, redis, keys, sendCode })` returns the Nest module, the gateway's
  `authenticator` and the `service`. The app shell wires it at startup (src/runtime.ts).
- `keysFrom(env)` reads `IDENTITY_FIELD_KEY`, `IDENTITY_LOOKUP_KEY` and `IDENTITY_TOKEN_KEY`:
  three different 32-byte random keys, base64. They live in the secrets store, never in code.
- `web: { issuer, clients, keys }` turns on Keycloak tokens for web users; the startup reads
  `KEYCLOAK_ISSUER` and `KEYCLOAK_CLIENTS`. `KeycloakKeySource` reads the realm's published keys;
  tests pass their own `SigningKeySource`.
- `SendCode` is how a code reaches a phone; `FakeSendCode` sends nothing and keeps the last code
  for tests. The startup picks the adapter from `SEND_CODE_ADAPTER` (only `fake`, refused in
  production, until T07 adds the live one). No other file chooses an adapter.
- `staff.storeRole(db, caller, storeId)`: the caller's role at a store (`owner`,
  `store_manager`, `cashier` or null). Other modules use it for store-scoped checks; a staff
  session counts only for its own store.
- `service.userForPhone(client, phone)`: the account for a number, made (with `user.created`) if
  it has none. Verification uses it for shoppers confirmed by a code at the till.
- `service.phoneHash(phone)`: the keyed hash of a number, for matching without keeping it.
- `account.approveSpending(db, userId, approval)`: Verification, Orders and Bills call it before
  spending points. It refuses unless the PIN is right, or fingerprint is switched on; wrong PINs
  are counted even when the caller's transaction rolls back.
- `FieldCipher`, `rolesFor`, `CONSENT_PURPOSES`, the `Approval` and `PinState` types, and the `Me`, `Session`, `StoreRole` and `StaffMember` types.

## Endpoints

| Route | Who | What |
| --- | --- | --- |
| POST /v1/auth/codes | anyone | Sends a 6-digit code. 60 seconds between codes, 5 an hour per phone, 10 an hour per device (`X-Device-Id`, else the address). |
| POST /v1/auth/sessions | anyone | Code valid 5 minutes, 5 tries. A new phone becomes a shopper and publishes `user.created`. Returns a 15-minute access token and a 30-day refresh token. |
| POST /v1/auth/refresh | anyone | Swaps a refresh token once; a reused one ends every session of that user. |
| POST /v1/auth/sign-out | signed in | Ends the given refresh token. |
| GET /v1/me, PUT /v1/me/language | signed in | The user, with roles from memberships. |
| POST, DELETE /v1/stores/{id}/devices | shop owner | Registers a shop device and returns its secret once; stopping it ends its sessions. |
| GET, POST /v1/stores/{id}/staff, PUT .../pin, DELETE | shop owner | Staff as cashier or store manager with a 4-digit PIN; removal ends their shop sessions. |
| GET /v1/devices/{id}/staff | the device (`X-Device-Secret`) | Names for the shop device's sign-in screen. |
| PUT /v1/me/profile | shopper | Name and home area (an id in reference.areas). |
| GET, PUT /v1/me/transaction-pin, PUT /v1/me/fingerprint | shopper | 4-digit PIN; changing it needs the current one; 5 wrong tries lock it for 30 minutes. Fingerprint goes on only with the PIN. |
| GET, POST /v1/me/consents | shopper | One record per answer, kept as history; the latest per purpose is current. |
| POST /v1/me/data-requests | shopper | Access or deletion, one open request of each kind. |
| POST /v1/auth/staff-sessions | the device | PIN sign-in; 5 wrong PINs lock it for 30 minutes. The session has only `merchant_staff` and acts only for that store. |

Errors are `{ error, message }`. Limits come from packages/config/params.ts.

## Web users

A Keycloak token (RS256, checked against the realm's keys, issuer and allowed clients) is tied
to the Chappi account with the same phone the first time it is used, then found by its Keycloak
subject. A person with an ops membership or a brand_admin membership must have passed the
authenticator step (`acr` of `mfa`), or the API answers `401 mfa_required`. A web session's
roles come from memberships and never include shopper. Unknown logins get `401 not_linked`.

## Data

Phone numbers and names are stored only encrypted (AES-256-GCM, key version in the first byte),
found by a keyed hash. Codes live only in Redis, hashed. Access tokens are signed (HMAC-SHA256)
and carry the user's roles; refresh tokens are stored hashed in `identity.refresh_tokens`.

## Events

`user.created` with `{ userId }`; `staff.added` with `{ storeId, userId, role }` and
`staff.removed` with `{ storeId, userId }`; `consent.changed` with `{ userId, purpose, granted,
policyVersion }`; `user.deletion_requested` with `{ userId, requestId }`. No personal data in events.

## Roles

Memberships map to the contract's roles in roles.ts: owner to merchant_owner, store_manager and
cashier to merchant_staff, brand roles to brand, supplier roles to distributor, ops_field,
ops_field_supervisor and ops_city_manager to the field roles, ops_risk to ops_fraud, and the other
ops roles by name. Everyone with a phone is also a shopper, except in a staff session.
