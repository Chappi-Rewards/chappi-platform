Enable required status checks on main when the organisation moves to GitHub Team.
Remove chappi-website from this repository; Chappi-Rewards/Website is the source (only CNAME differs).
T01-2: set TRUSTED_PROXY_CIDRS to the app network (10.40.1.0/24) in the API deployment, so rate limits count shoppers, not the edge proxies.
Identity: store each user's chosen language on their profile, read by LanguagePreferenceAdapter (U00-1).
Params: add photo upload limits (longest edge in pixels, JPEG quality) to docs/spec/params.md and params.ts; mobile-core compressPhoto takes them (U00-3b).
Mock API: hide a store's offers after MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE orders go unaccepted, until it counts stock (U00-4c).
Ledger: a public holiday calendar for Nigeria, so payouts skip holidays as well as weekends (U00-4e).
Params: the store's commission on bills and airtime it sells, from the aggregator agreement, so payouts can show it (U00-4f).
Params: add the launch parameters new in docs/spec/params.md (Chappi Partner Store qualification and standard, growth credit limits, campaign holdout, placement attribution window) to params.ts with tests, in the credit and campaign tasks that use them.
