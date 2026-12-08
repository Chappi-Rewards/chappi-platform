# Identity

Who is calling, and as what. T03-1 builds phone sign-in; staff PINs, the role matrix, profiles,
transaction PINs, consent, deletion and Keycloak follow in T03-2 to T03-4.

## Public interface (`index.ts`)

- `identity({ pool, redis, keys, sendCode })` returns the Nest module, the gateway's
  `authenticator` and the `service`. The app shell wires it at startup (src/runtime.ts).
- `keysFrom(env)` reads `IDENTITY_FIELD_KEY`, `IDENTITY_LOOKUP_KEY` and `IDENTITY_TOKEN_KEY`:
  three different 32-byte random keys, base64. They live in the secrets store, never in code.
- `SendCode` is how a code reaches a phone; `FakeSendCode` sends nothing and keeps the last code
  for tests. The startup picks the adapter from `SEND_CODE_ADAPTER` (only `fake`, refused in
  production, until T07 adds the live one). No other file chooses an adapter.
- `FieldCipher`, `rolesFor`, and the `Me` and `Session` types.

## Endpoints

| Route | Who | What |
| --- | --- | --- |
| POST /v1/auth/codes | anyone | Sends a 6-digit code. 60 seconds between codes, 5 an hour per phone, 10 an hour per device (`X-Device-Id`, else the address). |
| POST /v1/auth/sessions | anyone | Code valid 5 minutes, 5 tries. A new phone becomes a shopper and publishes `user.created`. Returns a 15-minute access token and a 30-day refresh token. |
| POST /v1/auth/refresh | anyone | Swaps a refresh token once; a reused one ends every session of that user. |
| POST /v1/auth/sign-out | signed in | Ends the given refresh token. |
| GET /v1/me, PUT /v1/me/language | signed in | The user, with roles from memberships. |

Errors are `{ error, message }`. Limits come from packages/config/params.ts.

## Data

Phone numbers and names are stored only encrypted (AES-256-GCM, key version in the first byte),
found by a keyed hash. Codes live only in Redis, hashed. Access tokens are signed (HMAC-SHA256)
and carry the user's roles; refresh tokens are stored hashed in `identity.refresh_tokens`.

## Events

`user.created` with `{ userId }`; no personal data in events.
