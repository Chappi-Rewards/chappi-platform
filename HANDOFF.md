# Handoff

## What changed
- U01-1b: the merchant app shell and the till, in apps/merchant-app (Expo SDK 58, React Native
  0.88.1, Android first), running against the in-app mock API. Its README says how to run it in
  Expo Go.
- Screens: sign-in and code, Home (today's sales, points, next payout, orders waiting), Till (pick
  products within stock, how the customer paid, record), the sale QR with its countdown and an
  SMS-code path for customers without the app, and Sale done.
- Logic lives in session.ts and till.ts, tested against the in-app API; every on-screen word is
  in the language packs (merchant.* keys, Hausa empty until translated).
- The Android bundle builds (expo export): Metro resolves the shared packages' .js imports to
  their TypeScript sources, and Babel compiles .mts. A JSON structuredClone covers Hermes.

## Decisions
- The shopper scans the sale QR (project owner); designs to follow (BACKLOG.md).
- Navigation is a small in-app state machine rather than a router package, to keep the
  dependency list to the Expo SDK; tabs show only screens that exist.
- The session lives in memory for now; the shop PIN and staff PINs need Identity routes.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-2: products and offers (search, add, price and stock, catalogue submission), online
  orders (accept, ready, item out, decline, handover) and the Orders tab.
