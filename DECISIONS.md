T00b-2: typescript, eslint, typescript-eslint, prettier added; approved as the tools named by T00's lint, formatting and TypeScript settings.

T01 split into T01-1 (CI) and T01-2 (MTN environments and CD). Tasks from T02 may proceed after T01-1. Acceptance checks that need staging are listed as open in HANDOFF.md and must pass on staging before the T10 checkpoint.

T00 audit: the database intentionally repeats the following values from `packages/config/params.ts`:

- `0004_offers.sql`: `points_rate_bps` minimum 50 (`MERCHANT_POINTS_MIN_BPS`), maximum 500 (`MERCHANT_POINTS_MAX_BPS`), default 100 (`MERCHANT_POINTS_DEFAULT_BPS`).
- `0006_ledger.sql`: `cap_bps` default 250 (`MERCHANT_MONTHLY_FEE_CAP_BPS`).
- `0005_verification.sql`: sale QR 15 minutes (`SALE_QR_EXPIRY_MINUTES`).
- `0007_campaigns.sql`: `buyer_fee_kobo` default 8000 (`VERIFIED_BUYER_FEE_KOBO`); `min_reward_per_buyer_day_kobo` default 12000 (`MIN_REWARD_PER_BUYER_DAY_KOBO`).
- `0002_identity.sql`: `failed_attempts` 0 to 5 (`TRANSACTION_PIN_MAX_ATTEMPTS`).
- `0012_seed_reference.sql`: rewards 50 (`REWARDS_FEE_BPS`), commission 400 (`ONLINE_ORDER_COMMISSION_BPS`), collections 20 (`COLLECTIONS_FEE_BPS`), bills 100 (`BILLS_COMMISSION_BPS`), restock 100 (`RESTOCK_ROUTING_FEE_BPS`), catalogue claim 5000000 (`CATALOGUE_CLAIM_ANNUAL_KOBO`), buyer fee 8000 (`VERIFIED_BUYER_FEE_KOBO`), setup 25000000 (`CAMPAIGN_SETUP_FEE_KOBO`), Pro 500000 (`PRO_PLAN_MONTHLY_KOBO`), sell-out 15000000 (`SELLOUT_REPORT_MONTHLY_CATEGORY_KOBO`), credit referral 100 (`CREDIT_REFERRAL_BPS`), supply margin 600 (`SUPPLY_MIN_MARGIN_BPS`).

Changing any of these needs a new migration.

T02-1: the project owner approved runtime dependencies `rxjs` and `reflect-metadata`, and development-only dependencies `@types/node`, `@types/pg` and `@vitest/coverage-v8`. NestJS, `pg`, `ioredis` and Vitest were approved for T02.

T02-1: `TRUSTED_PROXY_CIDRS` configures only explicitly trusted edge proxy addresses; forwarded headers are not trusted by default. Gateway rate limits remain fixed by the NFR.
U00-2: the project owner approved react, react-dom, @types/react and @types/react-dom for packages/ui (U00-2a), and storybook, @storybook/react-vite and vite for its Storybook (U00-2c). Web packages declare their own dependencies in their package.json.

U00-3 and U00-4: the project owner approved react-native-web (development, to test and show React Native components), openapi-fetch (typed client) and openapi-typescript (type generation, development).

Redemption: the project owner decided that a sale paid partly with points earns points only on the part paid in cash or by transfer. Added as step 4 of the redemption flow in the operating model and docs/spec/flows/redemption.md.

Payouts: the project owner decided that payouts go out every day, weekends and public holidays included; there is no holiday calendar. MERCHANT_PAYOUT_MAX_WORKING_DAYS and DISTRIBUTOR_PAYMENT_MAX_WORKING_DAYS are renamed MERCHANT_PAYOUT_MAX_DAYS and DISTRIBUTOR_PAYMENT_MAX_DAYS (still 1). The operating model and docs/spec (players, model, stack, payouts flow) say the same.

Daily check-in: the project owner decided that shoppers earn 1 point a day for checking in, and 2 points a day once they have checked in 10 days in a row, for as long as the streak lasts; a missed day starts again at 1 point. A new Chappi engagement budget funds these points, so none is unfunded. Added to the operating model (launch parameters and money rules), docs/spec and params.ts.

Rollout: the project owner decided that rollout benchmarks stay with leadership and are left out of docs/spec, the build prompts and the designs, and that all three cities may launch together. Tasks T10, T23 and T30 are called checkpoints. Nothing in the platform orders city launches: each city's launch month is data, and each city still needs its own launch checklist, including CITY_LAUNCH_MIN_DISTRIBUTORS.

Pace: the project owner decided Chappi is built as an MVP, fast. A task may change up to 25 files and about 1,500 lines (tests and generated code excluded), and the agent merges its own pull request once every CI check passes; the project owner reviews merged work (CLAUDE.md rules 9 and 24).

Hosting: the project owner chose Nobus Cloud in Lagos over MTN Cloud, whose sign-up stalled. Nobus offers managed Kubernetes, managed PostgreSQL and object storage in Lagos, billed in naira; Redis runs as a container. Managed PostgreSQL carries the ledger once automatic failover and Lagos-only backups are confirmed on the account; until then two servers under Patroni. docs/spec (stack, nfr, partners) and the operating model say the same. infra/mtn is rebuilt for Nobus in T01-2.

Till: the project owner confirmed that the shopper scans the sale's single-use QR (or confirms an SMS code), not that the shop scans the shopper's QR, so a shop cannot claim points with saved screenshots of customers' codes. The merchant and shopper designs are to be brought in line (BACKLOG.md).

U01: the merchant app uses Expo SDK 58 (expo, expo-crypto, expo-font, expo-status-bar), the Lato and Poppins font packages from @expo-google-fonts, and qrcode-generator (MIT, no dependencies) to draw the sale QR from plain views; covered by the project owner's standing approval for the Expo stack.

## Offline sales (U01-4a)
- Sales the till cannot send are kept on the phone with expo-sqlite's key-value store (the
  Expo SDK 58 package, under the standing approval for Expo dependencies) and sent oldest first.
- The app retries every `SALE_SYNC_RETRY_SECONDS` (30) while sales wait, and after each sale.
  A technical setting, kept in params.ts; not an operating rule, so not in the operating model.
- A sale Chappi refuses is moved to a separate list on the phone for support, never deleted.

## Field app (U02)
- The field team gets its own Expo app, apps/field-app ("Chappi Field", store.chappi.field),
  separate from the merchant app, as the designs are a separate app with their own tabs.
- Sign-in is by phone and SMS code, as the API offers; the design's staff number and PIN wait
  for Identity routes.
- Photos (U02-2): POST /v1/photos takes a base64 JPEG in JSON, at most PHOTO_MAX_BYTES, and
  returns a URL for the record. New params PHOTO_MAX_EDGE_PX (1280), PHOTO_JPEG_QUALITY_PERCENT
  (70) and PHOTO_MAX_BYTES (600,000). Where photos are stored (Nobus object storage in Lagos) is
  for the API build. New Expo SDK 58 packages: expo-image-picker, expo-image-manipulator,
  expo-location.
- AUDIT_MAX_PHOTOS (10) joins params.ts, matching the contract's limit on audit photos.
- Field work offline (U02-5): outcomes, follow-up visits and audits queue on the phone with
  expo-sqlite; photos taken offline wait in the queue and upload first when it sends. Onboarding
  stays online. New param FIELD_WORK_SYNC_RETRY_SECONDS (30).

## Ops console (U03)
- Next.js 16 with webpack (`next build --webpack`), as the stack names Next.js; webpack lets the
  console import the shared packages' TypeScript the way the apps do.
- Sign-in is by phone code for now, as the API offers; the design's work email, password and
  authenticator code wait for Keycloak (stack: web single sign-on and multi-factor login).
- Sections show by the actions the person's ops roles allow, read from GET /v1/ops/settings.
- PAYOUT_RUN_APPROVALS (2) joins params.ts; the mock and the console read it instead of a literal.

## Current app (T02A)
- Source: Chappi-Rewards/mobile-app, branch copilot/chappi-mvp-foundation, commit 86d90cb
  (2026-12-01), the only Expo shopper app found on SDK 58. The other repositories hold a WebView
  wrapper (mobile-app dev1) and Vite web apps (Mobile); none matches the spec's Lottie and tests.
- The app moves into apps/shopper-app as written, with the app ID store.chappi.app. Its git
  history (two commits) stays in its own repository, referenced by commit.
- The backend is plain JavaScript, so it is ported into Identity (T03) and Verification (T08),
  not moved; docs/spec/current-backend-map.md says where each part goes.
- Check-in earning, Missions and the placeholder Security, Support, Privacy and Terms pages sit
  behind flags in src/flags.ts, all off; only a development build can turn one on.
- The old rates are gone from the screens: the point value comes from POINT_VALUE_KOBO.
- App.tsx keeps its text in the component until T20, so it alone is exempt from the
  language-pack lint rule. lucide-react-native moves to 0.545.0, the first release that
  supports React 19.

## Identity (T03)
- T03 is split: 1 phone sign-in and sessions, 2 staff PINs and the role matrix, 3 shopper
  profile, transaction PIN, consent and deletion, 4 Keycloak for web users.
- Any valid Nigerian phone can ask for a code; one new to Chappi becomes a shopper when it signs
  in. Answering 404 for unknown phones would tell anyone which numbers use Chappi.
- Access tokens are signed by the API itself (HMAC-SHA256, 15 minutes, roles inside), so the
  gateway checks them without a database call; no new dependency. A role change reaches the
  token at the next refresh. Refresh tokens last 30 days, work once, and a reused one ends
  every session of that user.
- Code limits not given by the spec, now in params.ts: 60 seconds between codes, 5 codes an hour
  per phone, 10 an hour per device.
- Partner adapters are chosen only in src/runtime.ts from environment settings; modules see the
  interface. The fake code sender is refused when NODE_ENV is production.
- The gateway gains PublicWrite(): an anonymous write's Idempotency-Key is scoped to a UUID
  derived from the network address.
- Shop staff (T03-2): the owner registers the shop phone as a device and it keeps a secret;
  staff pick their name and enter their PIN there. A staff session carries only merchant_staff
  and one store, refreshes only while the device and the membership last, and never includes
  the person's shopper role. PINs are keyed with the lookup key, then scrypt; 5 wrong tries lock
  for 30 minutes (new params STAFF_PIN_*), counted in Redis.
- Staff names go in identity.shopper_profiles, the one place a person's name is kept.
- Every staff route is for the store's owner only; managers get more when the owner can grant
  them (players.md), not yet specified.
- New membership roles ops_field_supervisor and ops_city_manager (migration 0018), and
  ops_catalogue joins the contract's roles.
- Shopper account (T03-3): routes under /v1/me need the shopper role, so a shop staff session
  never reaches them. Wrong transaction PINs are counted in their own statement, outside the
  request's transaction, so a failed request still counts. Fingerprint approval is a setting
  the server checks; the phone's own fingerprint check stands behind it (no device signature
  yet). Access and deletion requests share identity.deletion_requests (migration 0019, kind).
- Web users (T03-4): Keycloak 26 realm in infra/keycloak, code flow with PKCE, password at
  level 1 and an authenticator code at level 2 (acr `mfa`). The API, not Keycloak, decides who
  needs level 2: anyone with an ops or brand_admin membership. Memberships stay the only source
  of roles; Keycloak only proves who the person is. A web login is tied to the Chappi account by
  the phone an admin sets in Keycloak, once, and only an admin can change that phone.

## Notifications (T07)
- T07 is split: 1 the send service, fallback, templates, delivery log and sign-in codes on fakes;
  2 the live providers (Termii with Africa's Talking, WhatsApp Cloud API, FCM and APNs), push
  tokens and delivery receipts.
- A channel "takes" a message when its provider accepts it within the template's timeout;
  delivery receipts (T07-2) update the log later. Sending is awaited in the request, so a code
  goes out before the API answers; a code that reaches no channel answers 503 and frees the
  person to ask again at once.
- Templates live in code (English, versioned with the code). notify.templates stays for edits
  from the ops console later.
- Sign-in codes go by SMS, then WhatsApp; push is not used for codes, as a person signing in
  has no session on that phone.
- Live providers (T07-2): push goes through FCM for Android and iPhone alike, with the APNs key
  uploaded to Firebase, so there is one push credential and no direct APNs connection. SMS is a
  chain, Termii on the DND route then Africa's Talking, inside the SMS channel. WhatsApp sends
  only templates Meta approved; anything else falls through to the next channel. Push tokens
  are stored encrypted, found by a keyed hash, and move with the phone to whoever registers it.

## Ledger (T04)
- T04 is split: 1 accounts, postings, reversal, idempotency and reads; 2 fee schedules from
  params.ts and the merchant fee cap; 3 points lots, spending, expiry and the hourly gap check.
- Amounts are JavaScript numbers checked as safe whole kobo (up to about ₦90 trillion), not
  bigint, so callers keep plain arithmetic; the database stores bigint.
- The property test uses a seeded generator in the test, not a property-testing library, as no
  library is named in the prompt.
- Vitest holds the Ledger module at 90% line coverage on its own.
- Fees (T04-2): a rate fee rounds down to whole kobo, in the payer's favour. The cap month is
  the Lagos calendar month. Revenue records the whole fee and the cap rebate account carries
  the part not charged, so revenue by line stays true and the rebate is visible.
- Points (T04-3): the hourly gap check takes the funded cash figure from the payment partner,
  so it is built and tested now and scheduled when Payments (T11) can read the partner's
  points reserve; until then nothing runs it hourly. Expiry runs through ledger.expire_points,
  which posts in the database and does not publish an event.

## Catalogue (T05)
- T05 is split: 1 products, barcode lookup with GS1, review queue, duplicates and merging;
  2 starter lists and brand claims; 3 OpenSearch search with synonyms and the live GS1 adapter.
- A submitted product waits in an "Uncategorised" category; approval files it under the brand
  and category the store proposed (the reviewer can merge instead). The category list proper
  comes with the starter lists.
- Sizes the catalogue can read are stored as value and unit; others stay as the store wrote
  them for the reviewer. An unbarcoded product may come without a photo, as the merchant app
  has no camera step for it; migration 0021 drops the database rule that required one.
- Barcodes need a right GTIN check digit, so misreads and typos never become records.
- Duplicate detection uses trigram similarity of names (pg_trgm), with weight for the same
  brand and the same size.
- Own catalogue first (T05-2, owner's direction): Chappi builds its own catalogue and depends
  on GS1 as little as possible. No outside registry is asked by default
  (CATALOGUE_REGISTRY_ADAPTER=none); an unknown barcode goes to the review queue as a store
  submission. A live GS1 adapter is no longer planned for T05-3; it can be added later behind
  the same interface. Barcodes still need a valid check digit.
- Brand claims: the fee is drawn from the brand's prepaid wallet when ops approve, through the
  ledger with the fee version; a wallet that cannot cover it is refused. One claim in force per
  product; a claim lapses after a year.
- The seed is a typed file (seed/catalogue-seed.ts), loaded at startup and safe to repeat.
- Search (T05-3): text search sits behind SearchIndex. PostgreSQL answers by default, so
  search works with no extra service; OpenSearch is switched on by setting its address, over
  its REST API with no client library. Synonyms are stored on each product's search document
  (its own and its category's), so a synonym change re-sends products instead of rebuilding
  analysers. The index follows product events through the catalogue's own relay subscriber,
  which only queues products; an indexer worker sends the queue. The synonym list is part of
  the catalogue seed file and awaits the catalogue team.

## Offers and stock (T06)
- T06 is split: 1 stores, offers, stock movements, hiding, low stock and merge handling;
  2 the nearby query with its performance test, and offline sync.
- Shop types follow the spec (owner's choice): provisions, pharmacy, bukka, beauty, and other.
  The field app's onboarding list is left as it is for now and aligned with the field service.
- Stores carry their city (Abuja, Kaduna or Kano) and area name (migration 0024), as the apps
  show them; every city is equal in the data.
- Only the owner or a store manager sets prices and stock; cashiers do not (players.md).
- A merchant's confirmation brings back an offer hidden as stale, but not one hidden because
  the store missed order confirmations; that needs the count cleared.
- When catalogue products merge, a store that sold both keeps one offer holding both stocks.
- Nearby ranks by distance rounded to the metre, then price, as a dense rank, so a Chappi Store
  and an independent store at the same distance and price share a rank. Default radius 3 km,
  100 m to 50 km allowed (params). On 2,000 stores and 400,000 offers the query takes about
  10 ms in the database.
- Offline sync is optimistic: each change carries the offer version the phone last saw; a
  mismatch is returned with the current offer, never merged. The batch's answer is stored
  (migration 0025), so a resent batch returns it unchanged. Up to 500 changes a batch.

## Verification (T08)
- The sale QR text is the QR record's ID, its expiry and an HMAC over both and the sale, keyed by
  `VERIFICATION_QR_KEY`. Only its hash is stored; the till redraws it from the record.
- A sale is verified only with proof, enforced by a database trigger (migration 0026): a QR
  claimed by the same shopper, a confirmed code for that shopper, or a confirmed payment.
- The phone code is 4 digits, lives 15 minutes (as the QR) and ends after 5 wrong tries
  (params). It is stored as a keyed hash in Postgres rather than Redis, so the claim and the
  code check run in one transaction. A shopper without the app gets an account for the number
  (Identity), so the points can follow when they sign in.
- An offline sale is one sent with `recordedAt`; it is priced from the store's offers at sync,
  gets no QR, and its code is good until 24 hours after the sale. Older sales are refused.
- Stock comes off when Offers reads `sale.verified`, never below zero.
- Sale views carry zero points until the Ledger posts them from `sale.verified` (T11).
- The scan-to-verified test runs locally (40 claims, well under 2 seconds); the staging load
  test waits for staging (T01-2).

## Fraud limits (T09)
- Fraud keeps its own history of verified lines from sale.verified, so its rules read no other
  module's tables; only clean sales count as rewarded. Stock comes from Offers' stockBefore.
- A day is a Lagos calendar day; a week is the 7 days up to the sale. Offline sales count at
  the time they were made.
- The per-shopper limit applies to campaign-eligible (barcoded) products, as those are the
  products campaigns can reward; Campaigns can narrow it to live campaign products later.
- A store's baseline uses its clean sales in its first 4 weeks on Chappi, computed once; no cap
  applies before then, or to a product it did not sell in those weeks.
- Cases follow the contract the ops console was built on: a hold takes one person; release,
  claw-back and suspension take a second (database check). T09 adds suspension, case notes,
  the stock rule and the payment-confirmed share over 30 days (evidence only).
- Every check publishes sale.cleared or sale.flagged, so Campaigns can wait for the outcome.

## Rewards posting (T10)
- Merchant points rate per store: default 1% (MERCHANT_POINTS_DEFAULT_BPS = 100), allowed 0.5%
  to 5% (50 to 500 basis points), set by the owner. The rate at posting time applies.
- Points are whole points rounded down, so a store never pays for a fraction of a point. The
  0.5% rewards fee is charged only on rewarded sales (points above zero), through the monthly
  2.5% cap; every verified sale counts towards the cap's sales.
- Rewards post after Fraud's check, on sale.cleared or sale.flagged: a flagged sale still earns
  the store's own points (Fraud's outcome decides campaign rewards only).
- A reversal or claw-back returns unspent points to the store; points the shopper already spent
  stay spent and the store bears them. The fee is refunded whole.
- Receipts are queued in the posting transaction and sent by a worker, as event consumers may
  only write to the database.

## Money partners (8 December 2026)
- The project owner chose a split: Payrep, a licensed microfinance bank, holds each shop's
  account, one-time accounts for transfer-paid sales, shop payouts and the link to Payrep
  terminals. Sterling Bank on SeaBaas keeps the campaign wallets, the ring-fenced cash behind
  points, the bills float, Chappi's own accounts, card checkout and lending.
- Why: one partner for shop collections and terminals, while the most sensitive money stays at
  a commercial bank (NDIC covers ₦5 million per depositor at commercial banks, ₦2 million at
  microfinance banks) and lending stays with the larger lender.
- Conditions before T11 signs Payrep: a national microfinance licence (shops in Abuja, Kaduna
  and Kano); a contract limiting its use of Chappi data to running shop accounts; confirmation
  that it sells no competing sales or rewards software; a daily settlement file.
- Cost: two adapters and two daily reconciliations in Payments, and a daily settlement between
  shop accounts at Payrep and Chappi's account at Sterling for fees and points spent. Sterling
  stays the fallback for shop accounts.

## App downloads before the stores (D01, 16 December 2026)
- The project owner asked for the app on the website until Google Play and the App Store are
  ready (the D-U-N-S number gates both accounts). chappi.store/download/ offers the Android
  file and the web app for iPhone; both are this shopper app, so one codebase serves all three.
- The Android file is signed with the release key that the Play Store build will use, so the
  store version updates it in place. Files are released on the public Website repository with
  their SHA-256 shown; website builds check chappi.store/downloads.json for updates.
- The web app is hosted at chappi.store/app/ on the existing GitHub Pages site, with no new
  hosting. It moves to Nobus with the rest if Pages limits it.
- Public release waits for the production API. The brought-in shopper app still calls the old
  development backend; it reaches the new API with U06 and T20.
- D02 (16 December 2026): the shopper app's sign-in, points, history and sale QR claim moved to
  the new API ahead of the rest of T20, so the downloaded app works when production opens. The
  old backend's check-in, shop list, shopping list and inbox are out of the app until U06 brings
  them back on new routes. GET /v1/me/points/history was added for the history screen. The API
  allows browser calls only from WEB_APP_ORIGINS (https://chappi.store), without credentials.


- D03 (16 Dec): the shopper app's daily check-in, shops list, shopping list and inbox are back,
  on new routes. Check-in follows the owner's rule (1 point a day, 2 after a 10-day streak,
  Lagos days), funded from Chappi's engagement budget. The shopping list is the new Orders
  module's first service; it prices each item at the lowest in-stock offer. Until the API is
  online, chappi.store/app/ carries a test version that runs on the contract mock in the page.

- U06 (16 Dec): the project owner made the "Chappi pilot interfaces" design the source of truth
  for the shopper app, bringing the current app's features into it (the update banner, the test
  version bar, help, privacy and terms pages, redemption). The middle tab is Scan, not My QR,
  because the shopper scans the sale QR at the till. The app is rebuilt in parts (U06a to U06d)
  on the shared mobile kit, with its words in the language packs.
- U06e (16 Dec): the owner asked for every shopper design screen to be built now, with gaps
  fixed later. Added to the contract and mock only: GET /v1/orders/{orderId}/payment and
  POST /v1/orders/{orderId}/pay-with-points (Payments). Provisional params, to be confirmed:
  PRIVACY_POLICY_VERSION, TERMS_URL, PRIVACY_POLICY_URL, SUPPORT_PHONE (empty). At the till the
  shopper chooses to earn or pay with points after scanning, since no route previews a sale.
  The shop-scans-shopper QR screen (SQR) stays out, per the Till decision.
- T19 (16 Dec): the owner asked for the API to be built now ("the API should be built ...
  asap"), so work continues past the T10 gate; its staging flow and sign-off run once Nobus is
  up. Pickup orders: stock is checked at placement and comes off at handover through the
  verified sale, not reserved, so two orders can compete for the last units; the store marks a
  line unavailable at packing. A late accept is refused and the worker cancels the order.
- T11a (16 Dec): pickup orders are paid by transfer into a one-time account at Payrep (fake
  partner until its documentation and keys arrive) or with points. Points are approved when
  the shopper pays but spent only at handover, so a cancel needs no points refund; if the
  shopper has spent them meanwhile, the handover settlement fails and is retried. Partner
  callbacks need no Idempotency-Key: the gateway keys them by their body.
