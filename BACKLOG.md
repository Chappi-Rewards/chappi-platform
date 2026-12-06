Enable required status checks on main when the organisation moves to GitHub Team.
Remove chappi-website from this repository; Chappi-Rewards/Website is the source (only CNAME differs).
T01-2: set TRUSTED_PROXY_CIDRS to the app network (10.40.1.0/24) in the API deployment, so rate limits count shoppers, not the edge proxies.
Identity: store each user's chosen language on their profile, read by LanguagePreferenceAdapter (U00-1).
Params: add photo upload limits (longest edge in pixels, JPEG quality) to docs/spec/params.md and params.ts; mobile-core compressPhoto takes them (U00-3b).
T02: the event relay and tracing integration tests (tests/events.integration.test.ts, tests/tracing.integration.test.ts) time out intermittently in CI (failed on #14 and #20, passed on re-run); find the cause before more subscribers are added.
Mock API: hide a store's offers after MISSED_ORDER_CONFIRMATIONS_BEFORE_HIDE orders go unaccepted, until it counts stock (U00-4c).
