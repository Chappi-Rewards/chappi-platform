# Contracts

`openapi.json` is the one API contract every channel uses (OpenAPI 3.1). Money is integer kobo,
rates are basis points, IDs are strings and times are ISO 8601 in UTC. Every write takes an
`Idempotency-Key` header. The contract grows by slice; see HANDOFF.md for the order.

## Types and client

- `src/schema.d.ts` is generated from the contract: run `pnpm --filter @chappi/contracts generate`
  after any change. `pnpm typecheck` fails if it is out of date.
- `createApi({ mode })` from `src/client.ts` returns a typed client (openapi-fetch). Writes get an
  `Idempotency-Key` automatically; pass your own when retrying, so a repeat is recognised. A
  `token` function adds the bearer token.
- `apiMode(value)` is the one switch between `mock` and `live`; apps read it from their
  configuration. Nothing else changes when an app moves to the real API.

## Mock API

`createMockFetch()` answers every route in the contract from seeded sample data, in memory and
with no server, so it runs inside tests, web apps and phones alike. It behaves like the gateway
on writes: a missing key is refused, a repeated key returns the first reply, and a key reused for
a different request returns 409. `pnpm --filter @chappi/contracts mock` serves the same mock over
HTTP on port 4010 (`MOCK_API_PORT`).

The bearer token picks who is calling: `mock-merchant` is Musa Abdullahi of Alhaji Musa Stores,
`mock-shopper` is Aisha Bello, `mock-distributor` is Ibrahim Sani of Northern Star
Distribution and `mock-brand` is Ngozi Eze of Sunrise Beverages, so the apps can share one mock and see each other's actions (a sale made at the
till and claimed by the shopper; a restock placed by the store and accepted by the distributor). With no token
the mock uses `MockOptions.user`, which defaults to the merchant.

Sample credentials work only in the mock: Aisha's transaction PIN is `1357` and every phone code
is `246810`. She starts with 2,450 points.

Sample data lives in `src/mock/fixtures.ts`: Alhaji Musa Stores in Nyanya (Abuja), Barka
Provisions in Kawo (Kaduna) and Dala Mini Mart in Sabon Gari (Kano), with invented products whose
barcodes sit in the GS1 restricted range, so they can never match a real product.

## Routes so far

- Identity: `GET /v1/me`, `PUT /v1/me/language`; `POST /v1/auth/codes` and `POST /v1/auth/sessions`
  sign in any app by phone and SMS code (in the mock every code is `246810`, and the token
  returned is that user's mock token).
- Offers and stock: `GET /v1/stores/{storeId}`, `GET /v1/stores/{storeId}/offers`, and
  `PUT /v1/stores/{storeId}/offers/{productId}`, the shop's price and stock for a catalogue product
  (added if new, including one it sent for review; saving confirms the offer).
- Catalogue: `GET /v1/catalogue/products`.
- Verification: `POST` and `GET /v1/stores/{storeId}/sales` (a sale may say how it was paid:
  cash, POS or transfer), `GET /v1/sales/{saleId}`,
  `POST /v1/sales/{saleId}/phone-code` and `/confirm`, `POST /v1/sale-claims` (scan to earn, or
  pay with points after a PIN or fingerprint approval).
- Ledger: `GET /v1/me/points`.
- Orders (pickup): `POST /v1/orders`, `GET /v1/me/orders`, `GET /v1/stores/{storeId}/orders`,
  `GET /v1/orders/{orderId}`, and `/accept`, `/ready`, `/handover` and `/cancel` on an order. The
  store sees the commission before it accepts but never the shopper's handover code; handover turns
  the order into a verified sale with points.
- Supply routing: `GET /v1/stores/{storeId}/suppliers`, `GET /v1/suppliers/{supplierId}/offers`,
  `POST` and `GET /v1/stores/{storeId}/restock-orders`, `GET /v1/suppliers/{supplierId}/restock-orders`,
  `GET /v1/restock-orders/{id}`, and `/accept`, `/decline` and `/confirm-delivery` on a restock
  order. Delivered stock is added to the store; a short delivery is `disputed`; the routing fee
  (`RESTOCK_ROUTING_FEE_BPS`) is charged on delivered goods only. A distributor sees only its own
  orders.
- Ledger and payments: `GET /v1/stores/{storeId}/wallet`, `GET /v1/stores/{storeId}/payouts`,
  `GET /v1/payouts/{payoutId}`, `GET /v1/stores/{storeId}/statements` and
  `PUT /v1/stores/{storeId}/payout-account`, with bank codes from `GET /v1/banks`. Today's payout
  is built live from the day's verified sales, redemptions, handed-over orders and released bonuses; every line is itemised, and fees
  stop at `MERCHANT_MONTHLY_FEE_CAP_BPS` of the month's sales, the rest coming back as a cap rebate.
- Bills and airtime: `GET /v1/bills/billers`, `POST` and `GET /v1/bill-purchases`. A shopper pays
  with points after a PIN or fingerprint approval; a store pays from its next payout, shown as a
  `bill_purchases` line. A customer number ending in `0000` makes the mock aggregator fail, so
  apps can show the refund.
- Credit rail: `GET /v1/stores/{storeId}/credit`, `POST` and `GET /v1/stores/{storeId}/credit/applications`.
  Stock credit is approved up to `MERCHANT_CREDIT_MAX_AVERAGE_PURCHASE_WEEKS` of average purchases,
  conventional or non-interest, only with consent to share sales history. Restock on stock credit
  must fit the available credit; delivered goods become money owed, repaid from payouts at no more
  than `CREDIT_REPAYMENT_MAX_PAYOUT_BPS` of the money in. Growth credit is for Chappi Partner
  Stores only, paid to an approved supplier, within `GROWTH_CREDIT_MAX_MONTHS_OF_SALES` of sales
  and `GROWTH_CREDIT_MAX_KOBO`. The store sees its progress against every Partner Store rule.
  `MockOptions.partnerStore` seeds Alhaji Musa Stores as an approved Partner Store.
- Campaigns: `POST` and `GET /v1/campaigns`, `GET /v1/campaigns/{id}`, and `/certificate`,
  `/launch`, `/pause`, `/resume` and `/end` on a campaign; `GET /v1/brand/wallet`. A draft carries
  a forecast of matched stores and buyer-days, and is refused below `MIN_REWARD_PER_BUYER_DAY_KOBO`.
  Launch needs the FCCPC certificate and moves the budget and `CAMPAIGN_SETUP_FEE_KOBO` out of the
  brand wallet; ending returns what is unspent. Sunrise Beverages owns Sunrise Malt and starts
  with ₦6,370,400 in its wallet. The mock runs points on purchase campaigns.
- Campaign rewards: `GET /v1/stores/{storeId}/campaigns`, `POST .../campaigns/{campaignId}/join`,
  `GET /v1/campaigns/{campaignId}/results` and `GET /v1/offers`. Matched stores (product in stock,
  outside the `CAMPAIGN_HOLDOUT_BPS` holdout) join in one tap. Each verified sale or handed-over
  order then earns brand points per unit, up to `CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS` and
  `CAMPAIGN_PRODUCT_SHOPPER_WEEKLY_UNITS` per shopper and product; the store's bonus is held for
  `BONUS_HOLD_DAYS`; the brand pays `VERIFIED_BUYER_FEE_KOBO` once per shopper per campaign per day;
  a campaign that cannot cover the next reward stops and returns the rest. Results withhold any
  figure drawn from fewer than `PRIVACY_AGGREGATE_MIN_SHOPPERS` shoppers; spend always shows and
  always equals rewards, bonuses and buyer fees.
- Distributor portal: `/profile`, `/stores`, `/settlements`, `/campaigns` and `/reps` under
  `GET /v1/suppliers/{supplierId}`, and `PUT /v1/suppliers/{supplierId}/offers/{productId}`. The
  profile holds every figure brands can see about the distributor; shops show deliveries and
  sell-through per product; settlements show who paid (the store, or the bank for stock credit),
  the routing fee and the net, paid the next day; reps earn `SHOP_ACTIVATION_BONUS_KOBO` per shop
  activated. A distributor sees only its own figures.
- Ops, money safety: `GET /v1/ops/fraud-cases` and `/{caseId}`, `/hold`, `/actions`,
  `/actions/approve` and `/actions/reject` on a case; `GET /v1/ops/payout-runs` and
  `/{runId}/approve`; `GET /v1/ops/audit-log`. Releasing a hold or clawing back waits for a second,
  different person; a payout run goes to the bank after two different approvers and leaves held
  money out; every ops write is in the audit log. Roles: `mock-ops-support` (Amina Yusuf) can only
  look; `mock-ops-fraud` (Bashir Lawal) holds and requests; `mock-ops-finance` (Halima Garba)
  approves cases and runs; `mock-ops-admin` (Kabiru Danjuma) does all of it and reads the audit log.
- Ops, people and catalogue: `GET /v1/ops/merchants` and `/{storeId}`, with `/notes` and `/status`
  (suspending a store stops its sales); `GET /v1/ops/shoppers?phone=` and `/{shopperId}/points`;
  `POST /v1/me/data-requests` from the shopper, `GET /v1/ops/data-requests` and `/{id}/complete`;
  `POST /v1/catalogue/submissions` from a store, `GET /v1/ops/catalogue/submissions` and
  `/{productId}/approve` (live, or merged into a catalogue product) or `/reject`.
- Support: `POST` and `GET /v1/support/tickets` (a merchant, shopper or distributor asks for
  help and follows their own tickets), `POST /v1/support/tickets/{ticketId}/messages` (the asker or
  support writes); `GET /v1/ops/support/tickets` (longest waiting first) and `/{ticketId}`, with the
  store it is about, and `/resolve`, audited. A support reply stops the waiting clock; the asker
  writing again reopens a resolved ticket.
- Settings: `GET /v1/ops/settings` lists every parameter in `params.ts`, read-only, and each ops
  role with its people and the actions the mock lets it take.
- Field and cities: `GET /v1/ops/field?city=` (the month's visits, onboarding, first verified sales
  and audits, by agent), `GET /v1/ops/field/agents/{agentId}` with its activation bonus and
  `/ride-along` (field lead, from today on); `GET /v1/ops/field/hubs` (kit below its reorder level
  is flagged); `GET /v1/ops/cities` and `/{city}/checklist`, with `/{itemId}/done` (field lead,
  audited). The distributor item needs `CITY_LAUNCH_MIN_DISTRIBUTORS` signed, and the hub item a hub.
- Field agent app: `GET /v1/field/today` (planned shops, the month and bonus earned and pending),
  `GET /v1/field/prospects/{id}`; `POST /v1/field/onboardings`, `GET` one, `PUT .../location`,
  `PUT .../kit` and `POST .../finish`, which puts the shop live only once the owner's setup,
  location, kit and test sale are done, and takes the kit from the agent's bag.
  `mock-field-agent` is Yusuf Adamu. The mock plays the owner (setup done at once; a phone ending
  `0000` fails the bank's identity check) and the agent's test purchase (on saving the kit).
- Field agent app, continued: `/outcome` on a prospect (owner out, or not interested and why);
  `GET /v1/field/kit` and `POST /v1/field/kit-requests` (refused beyond what the hub holds);
  `GET /v1/field/follow-ups` (shops onboarded within the last follow-up day, split by first sale,
  each with its next visit from `FOLLOW_UP_VISIT_DAYS`) and `POST .../{storeId}/visits` (asking for
  support opens a ticket); `GET /v1/field/audits` and `POST .../{auditId}` (photos required;
  traffic that looks wrong opens a `field_audit` fraud case). A field shop's first verified sale
  counts it as activated and earns the bonus. Today's plan adds follow-ups and audits due.
- Field photos: `POST /v1/photos` takes a base64 JPEG of at most `PHOTO_MAX_BYTES` from the field
  team and returns the URL to put in an onboarding location or an audit; the mock stores nothing.
- Field roles: `mock-field-supervisor` (Halima Danjuma) sees `GET /v1/field/team` and
  `/{agentId}` and books ride-alongs for her agents; `mock-city-manager` (Zainab Umar) sees the
  Abuja field month and hubs only.

The mock follows the parameters in `packages/config/params.ts`: sale QRs expire after
`SALE_QR_EXPIRY_MINUTES`, the PIN locks for `TRANSACTION_PIN_LOCK_MINUTES` after
`TRANSACTION_PIN_MAX_ATTEMPTS` wrong tries, a point is worth `POINT_VALUE_KOBO`, an order not accepted within `ORDER_ACCEPTANCE_MINUTES` is
cancelled and refunded, and the commission is `ONLINE_ORDER_COMMISSION_BPS`.

## Adding a route

1. Add the path to `openapi.json` and run `generate`.
2. Add its handler in `src/mock/router.ts` and an example request in `src/contracts.test.ts`.
   The test fails until both exist, and checks every reply against the contract.
