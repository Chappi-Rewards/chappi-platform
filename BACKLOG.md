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
Mock API (U00-4q): count a shop onboarded in the field app as activated, and pay its bonus, on its first verified sale.
Field app: the reminder schedule for follow-up visits ("day 7 and day 14" in the design) needs a rule in the operating model and params.ts before the app sets it (U00-4p).
T01-2: rebuild infra/mtn as infra/nobus (Nobus Kubernetes Engine, managed PostgreSQL, object storage, Redis container) and point the GitHub Actions deploy at it; Nobus API credentials go in GitHub Actions secrets, never in code or chat.
Hosting: confirm on the Nobus account that managed PostgreSQL fails over automatically and keeps every backup in the Lagos availability zone.
