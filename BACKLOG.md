Enable required status checks on main when the organisation moves to GitHub Team.
Remove chappi-website from this repository; Chappi-Rewards/Website is the source (only CNAME differs).
T01-2: set TRUSTED_PROXY_CIDRS to the app network (10.40.1.0/24) in the API deployment, so rate limits count shoppers, not the edge proxies.
Identity: store each user's chosen language on their profile, read by LanguagePreferenceAdapter (U00-1).
Params: add photo upload limits (longest edge in pixels, JPEG quality) to docs/spec/params.md and params.ts; mobile-core compressPhoto takes them (U00-3b).
Mock API: hide a store's offers after MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE orders go unaccepted, until it counts stock (U00-4c).
Params: the store's commission on bills and airtime it sells, from the aggregator agreement, so payouts can show it (U00-4f).
Mock API: run the other seven campaign types (instant discount, bundle, trial, repeat purchase, sell-through target, stocking, display) as Campaigns builds them (U00-4h).
Mock API: seed a live Sunrise Malt campaign with two weeks of rewards across 20 or more shoppers, so Brand Hub screens show results from the start (U00-4i).
Mock API: delivery jobs offered to distributors on their routes (Chappi Retail and online-order deliveries), with the Delivery service in Phase 2 (U00-4j).
Shopper app (U06): daily check-in (one a Lagos day, streak per CHECK_IN_* params, posted to the ledger with CHECK_IN_POINTS_FUNDER) and the shopping list with points expected at a chosen shop, as in the approved design (SCheckIn, SList).
Ops console: points adjustments by support within a limit set in params.ts ("adjust up to 500 points" in the Role design); the limit is not yet in the operating model (U00-4n).
Ops console: the field activation target ("Target 80%" in the Field design) needs a value in the operating model and params.ts before U00-4o shows it (U00-4n).
T01-2: rebuild infra/mtn as infra/nobus (Nobus Kubernetes Engine, managed PostgreSQL, object storage, Redis container) and point the GitHub Actions deploy at it; Nobus API credentials go in GitHub Actions secrets, never in code or chat.
Hosting: confirm on the Nobus account that managed PostgreSQL fails over automatically and keeps every backup in the Lagos availability zone.
Designs: change the merchant New sale, Scan customer and Redeem screens and the shopper My QR tab to the sale QR the shopper scans (DECISIONS.md, Till); fix the Help answer "Every working night" to every night.
Merchant app: keep the session across restarts with expo-secure-store, and add the shop PIN and staff PINs (needs Identity routes).
Merchant app: payments collected through Chappi (a transfer account per sale, Chappi QR, linked POS) need Payments routes; U01 records cash, POS and transfer as information only.
Language packs: Hausa for the merchant.* keys, from a native speaker.
Merchant app: a Low stock lane in Products, once a low-stock threshold is set in params.ts.
Merchant app: scan a product barcode with the camera (needs expo-camera) in Add a product and the till.
Restock: pay a distributor now from the Chappi shop account (design MRestockPay) needs a payment option in NewRestockOrder and Payments routes.
Restock: a photo of short or damaged goods on the delivery problem screen needs an upload route.
Wallet: download a monthly statement as PDF and share it with a bank (design MStatement) needs a statement document route.
Wallet: name the finance partner in the credit screens once it is a parameter or partner setting.
Merchant app: staff and staff PINs (designs MStaff, MStaffAdd, MPin) need Identity routes for staff members and their permissions.
Merchant help: WhatsApp chat and call buttons need the confirmed Chappi support number (the design shows a placeholder) as a parameter.
Merchant app: shop QR for transfers and shop lookup (design MShopQR), and POS terminal and owner identity rows in shop details, need routes and a QR payload rule.
Apps: move Screen, Body, Row, Segments and the phone helpers into packages/mobile-core; the merchant and field apps each have a copy.
Field app: sign in with staff number and PIN (design FSignIn) needs Identity routes for staff credentials.
Field onboarding: the QR the owner scans to install Chappi for Business (design FOnboard) needs the store listing or install link.
API build: store field photos in Nobus object storage in Lagos behind POST /v1/photos.
Field follow-up: Call the owner (design FShopFollow) needs a call route or the owner's number for the agent; the API shows only the last four digits.
Field team view: Message the agent (design FAgent) needs a messaging route between supervisors and agents.
Ops console: sign in with work email, password and authenticator code through Keycloak (design OSignIn), and keep the session across reloads.
Ops fraud: show names, not user IDs, for who asked and who approved a decision (CaseDecision carries IDs only).
Ops console campaigns (designs OCampaigns, OCampaign, OCampaignSetup, OApproval) need ops campaign routes: list across brands, review and approval before launch.
Ops console distributors (designs ODistributors, ODistributor, ODistributorAdd) need ops distributor routes: list, scorecard and adding a distributor.
Ops console role editing (design ORole) and exports (OExport, ODataSent) need routes; the read-only settings view is built.
Shopper app (T20): move App.tsx text into the language packs and remove its lint exemption; split the single 1,270-line file into screens.
Shopper app (T20): Lottie completion moments, reduced-motion support and screen tests, which the brought-in app does not have.
Shopper app (T02A remainder, with T20): move its theme, API client and sign-in screen into packages/mobile-core; there are no Lottie assets, splash art or completion modal in the brought-in app to extract.
Shopper app (T02A remainder): run eas init under the Chappi Expo organisation, set EXPO_PUBLIC_API_URL per environment, and install a development build as store.chappi.app on Android and iOS.
Merchant, field and portal apps: on the real API an unknown phone signs in as a shopper, so each app should say when the phone has no shop, supplier or team role instead of expecting 404.
Apps: keep the refresh token in secure storage and call refreshSession when a call answers 401.
Identity: live SendCode adapter over Notifications (T07), and the three identity keys in the secrets store for each environment (T01-2).
Merchant app: Staff screens (add staff with PIN, list, remove), shop device registration, and the staff PIN sign-in screen on a registered device, against the T03-2 routes.
Identity: let the owner grant a store manager more than staff work (players.md: access unless the owner grants it).
Identity: reset a forgotten transaction PIN with a phone code.
Identity: sign fingerprint approvals with a key held on the phone, so the server can check them.
Reference data: the seed has Lagos as the only city; add Abuja, Kaduna and Kano and their areas so shoppers can pick a home area (no launch order in the data).
Ops console: list and complete data requests against identity.deletion_requests (listDataRequests); carry out deletions.
Shopper app (T20): profile, transaction PIN, fingerprint and consent screens against the T03-3 routes.
Ops console, Brand Hub and supplier portal: sign in through Keycloak (code flow with PKCE, acr_values=mfa for ops, again on 401 mfa_required) instead of the phone code, and keep the session across reloads.
Infra (T01-2): run Keycloak 26 on Nobus with PostgreSQL, import infra/keycloak/realm-chappi.json, and set KEYCLOAK_ISSUER for the API.
Notifications: in-app notification centre routes (list, mark read) for the shopper and merchant apps.
Notifications: delivery receipt webhooks (Termii, Africa's Talking, WhatsApp statuses) that mark deliveries delivered or failed; needs a gateway rule for provider callbacks, which carry no Idempotency-Key.
Shopper, merchant and field apps: get the FCM token with expo-notifications and call setMyPushToken after sign-in.
Ledger: run checkPointsGap every hour against the payment partner's points reserve (T11), and expirePoints daily; both need a scheduled worker.
Ledger: publish an event for each expiry ledger.expire_points posts, so shoppers can be told.
Catalogue: a worker that runs alertOverdue (the 24-hour review alert) every few minutes, with ledger expiry and the gap check.
Merchant app: take a photo for an unbarcoded product, and say when a barcode's check digit is wrong (invalid_barcode).
Ops console: show overdue and possible duplicates in the catalogue queue, and edit a pending product's size before approving.
Catalogue seed: the catalogue team's category list and the starter lists (about 200 products each for provisions, pharmacy, bukka and beauty, with real barcodes) go into seed/catalogue-seed.ts.
Shop types: the field app's onboarding offers provisions, kiosk, market stall and pharmacy; the spec and the starter lists use provisions, pharmacy, bukka and beauty. Settle one list with Offers and stock (T06).
Workers: run claims.expire daily with the other scheduled jobs.
Infra (T01-2): run OpenSearch on Nobus, set CATALOGUE_SEARCH_ADAPTER=opensearch and OPENSEARCH_URL, run SearchIndexer.rebuild() once, and measure search under 1 second on staging.
Catalogue seed: synonyms for local product names in English, Pidgin, Yoruba, Hausa and Igbo from the catalogue team.
Workers: run offers hideStale daily with the other scheduled jobs.
Field app: align onboarding shop types with the spec (provisions, pharmacy, bukka, beauty, other) when the field service is built.
Stores: routes for the owner to change hours, pickup and delivery settings and the points rate (merchant app settings).
Workers: run verification expireOffline hourly with the other scheduled jobs.
Verification: paying with points at the QR claim (payWithPoints) with the Ledger's redemption, and the points earned on each sale view from Ledger postings.
Verification: run the scan-to-verified load test on staging (p95 under 2 seconds at 50 verified sales a second) once staging is up.
Merchant app: send customerPhone with offline sales and confirm their codes on sync; show paymentConfirmed.
Ops console: show case notes, the payment-confirmed share and each flag's sale on the fraud case screen, with a note box and a suspend action.
Offers and Verification: act on store.suspended (hide the store's offers and refuse its sales) and on case.decided for the Ledger's holds and claw-backs (T10, T22).
Fraud: run the 200 ms rule-time check against staging with the load test once staging is up.
T10 gate: a flow test against staging (sign in, open store, add offer, record sale, confirm code, exact kobo on shopper, merchant and Chappi revenue accounts) once T01-2 is up, using a staging code reader or test numbers; then a person signs off.
Notifications: retry failed queued deliveries with backoff; a receipt when a sale's rewards are reversed.
T11: confirm Payrep's national microfinance licence, data-use clause and settlement file before building its shop account and terminal adapters.
Shopper app: register the push token after sign-in (PUT /v1/me/push-token) so receipts reach the phone; with T20.
App downloads: a workflow that builds the web app and opens a pull request on the Website repository (needs a token for that repository in Actions secrets).
App downloads: test the sale QR scanner in Safari on a real iPhone; the phone code covers any phone where it fails.
App downloads: replace the Home Screen icons with exports from the vector brand mark.
Shopper app: ask for location in the Stores tab and pass lat and lng, so nearby shops come first.
App downloads: an EXPO_TOKEN for the Chappi Expo organisation in Actions secrets, then a workflow that builds the Android file.
Notifications: give each inbox message its template key, so the app can show it in the shopper's language (titles are English from the API today).
Contract mock: record check-ins and claimed sales in the shopper's points history, so the test version's History matches its balance.
Contract mock: seed one live brand offer, so the test version's Offers tab shows one.
Shopper app params to confirm: PRIVACY_POLICY_VERSION from counsel, TERMS_URL and PRIVACY_POLICY_URL once the pages are on chappi.store, SUPPORT_PHONE for WhatsApp and calls (empty sends shoppers to the in-app chat).
Shopper app: a native location permission (expo-location) so phones order shops by distance and show the shopper on the map; the web build uses the browser's location.
Shopper app: show the scanned sale's shop and amount before the shopper chooses to earn or pay with points (needs a sale preview route).
Payments: the Payrep adapter (one-time order accounts, transfer callbacks and their signature scheme, refunds) once Payrep's API documentation and keys arrive; the fake runs until then.
Verification: paying a sale with points at the till (claimSale with payWithPoints) still answers points_payment_unavailable; it needs the redemption flow (docs/spec/flows/redemption.md).
Bills: the live aggregator adapter, the float alert threshold in params.ts, and the merchant's commission for bills sold at the till once the aggregator's rates are known.
Campaigns: the live Sterling wallet account and its callbacks (the fake partner opens wallet accounts until then).
Campaigns: rewards for a sale Fraud flagged and later cleared by a case (flagged sales earn no campaign rewards today).
Campaigns: take back unspent brand points when a sale is reversed (held bonuses come back today; points stay with the shopper).
Campaigns: listSupplierCampaigns, the other campaign types, and the results CSV export.
Campaigns: notify the shopper of brand points earned (the store-points receipt covers store points only).
Staging: move from the temporary Render host to Nobus staging once Nobus is live.
Credit: the live Sterling lending adapter (decisions, paying distributors); Partner Store approval by ops before growth credit (stores meeting every rule are treated as Partner Stores today).
Field: ops screens to add field people, hubs and planned shops (staging uses the demo); object storage for photos in production; a bank identity check (BVN or NIN) at onboarding; fraud-requested and display-check audits raised from cases and campaigns.
Brand Hub: sell-out reports, the supply chain view, invoices, team invites and company (Keycloak) sign-in, and the other seven campaign types, each with its API routes (T26 remainder).
Supplier portal: available stock per product on the price list (design DPriceEdit) needs a stock field on supplier offers.
Supplier portal: download the monthly statement as PDF (design DStatement) needs a statement document route; rep bonuses and delivery jobs on it need their own figures by month.
Supplier portal: team and access (designs DTeam, DTeamAdd) and company sign-in through Keycloak need Identity routes for distributor staff and roles.
Supplier portal: dispute handling (designs DDisputes, DDispute, DAdjust) needs routes to answer a short delivery; disputed orders are listed read-only today.
Supplier portal: products the distributor sells that are not yet in the catalogue (design DPrices "Needs matching") need a matching request route.
