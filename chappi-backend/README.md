# Chappi development backend

This Node.js/PostgreSQL foundation includes Nigerian phone sign-in, sessions,
ledger records, sale QR creation, catalogue, shopping lists and in-app
notifications. Daily check-in rewards are retired, and financial flows are
restricted as described below. It is not production-ready.

## Ledger safety status

The ledger is **not ready for real money**. Sale reward claims, verified-sale
reversals, campaign funding and clawbacks, and redemptions are deliberately
unavailable. The database also rejects non-opening ledger inserts. In
particular, creating an operator campaign wallet is not evidence that a
payment partner received funds.

The legacy conversion records 10 old points as 1 new point (1 point = ₦1),
rounded up per shopper to a whole point, with a 12-month expiry. Existing
fractional opening entries are retained and the rounding difference is a
separate launch-funded entry with the same expiry. Conversion and rounding
records prevent duplicate issuance or notices on migration reruns. This
rounding increases the launch liability and requires launch-budget funding.
New ledger entries are append-only.
History now reads the new ledger and shows the funder and expiry of reward
credits. If a shopper already has ledger debits, their balance is unavailable
until those debits can be allocated to the original credit lots; calculating it
by subtracting all debits from unexpired credits can lose money.

Before removing the safety gate, implement and test confirmed partner
prefunding, lot-level spending and expiry (including returning unused
brand-funded points), refunds, concurrent/idempotent posting, and daily
reconciliation to independently obtained payment-partner balances. Existing
ledger activity must be reconciled, not guessed. The retained prototype code
behind the gate must not be used as evidence that these flows are complete.

## Local setup

Use Node.js 20 or later and create a dedicated PostgreSQL database. From this directory:

```powershell
npm.cmd install
$env:DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/chappi'
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$env:OTP_SECRET = [Convert]::ToBase64String($bytes)
$env:NODE_ENV = 'development'
$env:OTP_PROVIDER = 'development'
npm.cmd run migrate
npm.cmd start
```

Set database credentials for your environment; never commit them. Keep `OTP_SECRET` stable across restarts. The server defaults to `127.0.0.1:3000`; `HOST` and `PORT` can be set for local device testing. It prints development codes to the server console and does not send SMS. Use only a trusted network: this development server does not provide TLS. Set `OTP_PROVIDER=disabled` to disable code requests and verification. Development delivery is rejected when `NODE_ENV=production`.

`GET /health` checks the database connection. The app uses `POST /auth/request-code`, `POST /auth/verify-code`, `GET /account`, `GET /history`, `GET /notifications`, `POST /notifications/read`, and `POST /auth/logout`. Authenticated requests use a bearer session token. `POST /checkins` returns 410; push delivery is not implemented.

## SMS and sign-in protection

For Termii, set `OTP_PROVIDER=termii`, `TERMII_BASE_URL` to the HTTPS origin shown in the Termii dashboard, `TERMII_API_KEY` to the account API key, and `TERMII_SENDER_ID` to an approved sender ID (3–11 alphanumeric characters or spaces). Enable Termii's DND transactional route for the account before testing. The backend sends Chappi-branded messages through Termii; it does not put provider credentials or branding in the app. Never commit credentials. Provider acceptance does not guarantee delivery: test with real Nigerian numbers and networks.

Verification codes expire after ten minutes, allow five incorrect guesses, and are single-use. Requests have a 60-second per-number cooldown. PostgreSQL-backed fixed one-hour limits apply across backend instances: 5 code requests per phone, 20 per IP, 20 verifications per phone and 60 per IP. Counters include rejected and failed attempts, and stored keys are keyed hashes rather than raw phone numbers or IPs. Rotate `OTP_SECRET` only with a plan: it invalidates outstanding codes and resets the effective rate-limit keys.

By default the backend uses the socket peer's IP and ignores forwarded headers. Behind a reverse proxy, set `TRUSTED_PROXY_IP` to its exact socket IP only if the proxy overwrites `X-Forwarded-For` with a single verified client IP and direct backend access is blocked. Otherwise all users behind the proxy share one IP limit, or untrusted clients could evade it. Use additional edge rate limits, secure TLS termination and monitoring in production.

## Merchant checkout integration

After applying migrations, provision a merchant from a trusted backend environment:

```powershell
npm.cmd run create-merchant -- 'Merchant name'
```

The command prints the merchant's API key once. Store it in the merchant's server-side secret manager; never embed it in the mobile app or a public checkout client. Each merchant has its own credential. Deactivating its database record blocks new purchases and outstanding claims.

Rotate or deactivate a merchant from a trusted backend environment:

```powershell
npm.cmd run manage-merchant -- rotate 123
npm.cmd run manage-merchant -- deactivate 123
```

Rotation immediately invalidates the previous key and prints the new key once. Coordinate the change with the merchant; there is no overlap period. Deactivation invalidates credentials and blocks outstanding QR claims. Both operations require an active merchant.

An authorized merchant server submits **only completed, eligible transactions** to `POST /merchant/purchases` with `Authorization: Bearer <merchant key>` and JSON:

```json
{
  "reference": "unique-pos-transaction-reference",
  "channel": "in_store",
  "lines": [{ "productId": 123, "quantity": 2, "unitPriceKobo": 2599 }]
}
```

The response contains `qrPayload` and `expiresAt`; render the payload as a QR at checkout. The payload now represents a canonical sale, not an amount-only purchase. References must be stable and unique per merchant and use letters, digits, `.`, `_`, `:` or `-` (up to 128 characters). Retrying a reference requires the same sale total and product lines. A changed line, claimed sale or expired sale is rejected.

The authenticated customer would scan the QR using `POST /purchases/claim`, but
sale claims are currently disabled by the ledger safety gate.

`POST /merchant/sales/reverse` can reverse an unverified sale. Reversal of a
verified sale is disabled until compensating ledger entries can be reconciled.
Partial refunds are not supported.

An actual POS integration, secure credential distribution, refund reconciliation, and operations for expired codes are still required.

## Central catalogue

Chappi operators add canonical master products from a trusted backend environment:

```powershell
npm.cmd run upsert-product -- 'Example product' --gtin=1234567890123 --brand=Example --size=500g --unit=pack --category=Personal care
```

For unbarcoded goods, use `--chappi-code=<code>` instead of `--gtin=<barcode>`. Unknown merchant submissions enter the 24-hour catalogue review queue and can be approved or rejected with `npm.cmd run review-catalogue`. `GET /catalogue` lists active master products. `GET /offers` lists active merchant/store offers with price and stock. `GET /shopping-list-v2` and `POST /shopping-list-v2/items` manage canonical shopping-list items.

## Tests

`npm test` runs unit tests. Integration tests require a **dedicated test database**:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/chappi_test'
npm.cmd test
```

The integration test applies the initial schema and creates and removes its own test accounts. Without `TEST_DATABASE_URL`, it is skipped.

## Before launch

- Configure and verify Termii sender approval, DND activation, delivery and billing; add abuse monitoring and deployment-level protection.
- Deploy behind HTTPS with protected database connections and secrets, and add operational monitoring, backup and recovery.
- Integrate a real merchant POS and define independent payment and refund verification. VTpass is behind an adapter, but redemption remains disabled until safe ledger reservation and provider reconciliation are implemented. PayRep, if selected, must run behind Chappi's own interface, subject to provider requirements.
- Confirm production points, fraud, privacy, retention and account lifecycle policies; complete integration and device tests.
