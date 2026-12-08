# Identity

Who is calling, and as what. T03-1 built phone sign-in, T03-2 shop staff and shop devices;
profiles, transaction PINs, consent, deletion and Keycloak follow in T03-3 and T03-4.

## Public interface (`index.ts`)

- `identity({ pool, redis, keys, sendCode })` returns the Nest module, the gateway's
  `authenticator` and the `service`. The app shell wires it at startup (src/runtime.ts).
- `keysFrom(env)` reads `IDENTITY_FIELD_KEY`, `IDENTITY_LOOKUP_KEY` and `IDENTITY_TOKEN_KEY`:
  three different 32-byte random keys, base64. They live in the secrets store, never in code.
- `SendCode` is how a code reaches a phone; `FakeSendCode` sends nothing and keeps the last code
  for tests. The startup picks the adapter from `SEND_CODE_ADAPTER` (only `fake`, refused in
  production, until T07 adds the live one). No other file chooses an adapter.
- `staff.storeRole(db, caller, storeId)`: the caller's role at a store (`owner`,
  `store_manager`, `cashier` or null). Other modules use it for store-scoped checks; a staff
  session counts only for its own store.
- `FieldCipher`, `rolesFor`, and the `Me`, `Session`, `StoreRole` and `StaffMember` types.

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
| POST /v1/auth/staff-sessions | the device | PIN sign-in; 5 wrong PINs lock it for 30 minutes. The session has only `merchant_staff` and acts only for that store. |

Errors are `{ error, message }`. Limits come from packages/config/params.ts.

## Data

Phone numbers and names are stored only encrypted (AES-256-GCM, key version in the first byte),
found by a keyed hash. Codes live only in Redis, hashed. Access tokens are signed (HMAC-SHA256)
and carry the user's roles; refresh tokens are stored hashed in `identity.refresh_tokens`.

## Events

`user.created` with `{ userId }`; `staff.added` with `{ storeId, userId, role }` and
`staff.removed` with `{ storeId, userId }`. No personal data in events.

## Roles

Memberships map to the contract's roles in roles.ts: owner to merchant_owner, store_manager and
cashier to merchant_staff, brand roles to brand, supplier roles to distributor, ops_field,
ops_field_supervisor and ops_city_manager to the field roles, ops_risk to ops_fraud, and the other
ops roles by name. Everyone with a phone is also a shopper, except in a staff session.
