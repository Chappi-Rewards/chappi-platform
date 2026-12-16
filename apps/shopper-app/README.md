# Shopper app

The Chappi shopper app (Expo SDK 58). App ID: `store.chappi.app`. Its screens follow the
"Chappi pilot interfaces" design, shopper page, which is the source of truth (DECISIONS.md, U06),
built on the shared mobile kit (`packages/mobile-core`) and fonts like the merchant app. Every
word is in the language packs under `shopper.*`.

## Run

```sh
EXPO_PUBLIC_API_URL=https://... pnpm --filter @chappi/shopper-app start
```

The app talks to the Chappi API at `EXPO_PUBLIC_API_URL` (`src/api.ts`). It keeps the session (a
short token and a one-use refresh token) and renews it once when the token expires. Every write
carries an `Idempotency-Key`.

## Screens

`src/App.tsx` holds the places, the Back map (`PARENT`) and the tab bar; each screen is in
`src/screens/`, and the design's parts (header, rows, panels, check-in bar) in `src/ui.tsx` and
`src/icons.tsx`.

- Sign-in by phone and SMS code; the language, chosen before or after sign-in, follows the
  account (`PUT /v1/me/language`).
- Home: points card, daily check-in (`src/checkin.ts`, 1 point a day, 2 from the 11th day in a
  row), shortcuts and the bell with the unread dot.
- Check-in rules, notifications, points history and its detail.
- Scan: the sale's single-use QR from the cashier (the shopper scans, DECISIONS.md, Till), or
  the phone number for the shop's SMS code.
- Shops and a shop's page: its offers, search, and a pickup basket (`src/basket.ts`, one shop at
  a time, the shop's points estimated at its own rate).
- Basket, order placed, order status with the pickup code and steps, cancel, and My orders.
- Shopping list: search to add, quantities, the estimate at today's lowest prices; walk in with
  a tick list, or order the list for pickup from a chosen shop.
- After a scan, earn points on the sale or pay it with points and the PIN; paid-with-points
  receipt.
- Shops map (drawn from shop locations, with the shopper when the browser shares a location),
  the shopping list priced at a chosen shop, and pickup orders paid by transfer to a one-time
  account or with points; directions to the shop.
- Privacy and consent switches, terms and privacy policy links, WhatsApp and call (the chat
  until a support number is set in params), and Something is wrong on a points entry.
- Offers tab and an offer's page (brand campaigns live at Chappi shops), and the top offer on
  Home.
- Airtime, data, electricity and TV paid with points, approved with the transaction PIN.
- Me: the person, language, My orders, PIN (set or change), your data (a copy, or deleting the
  account), help answers and a chat with Chappi support, and sign-out.

The test version (`EXPO_PUBLIC_TEST_SERVER=1`) signs in with 0803 000 0002 and code 246810; its
sample PIN is 1357.

## Builds

`eas.json` has three profiles: development, staging and production. Each reads
`EXPO_PUBLIC_API_URL` from its environment in the Chappi organisation's Expo project
(development, preview and production), so no address is in the code. The staging profile points
at the staging API once T01-2 brings it up. Linking the project (`eas init`, which writes the
project ID into app.json) needs the Chappi Expo organisation and is done by its owner.

## Interface

`src/points.ts`: `pointsFor(naira)` and `POINT_VALUE_TEXT`, from `POINT_VALUE_KOBO`.

## Before the app stores: Android file and web app

Until Chappi is on Google Play and the App Store, shoppers get it from chappi.store/download/
(the Website repository): an Android file, and this same app as a web app at chappi.store/app/
for iPhone. Both need a live API to be of use, so publish them for the public only once
production is up; testers can use staging builds.

- **Test version.** `EXPO_PUBLIC_TEST_SERVER=1 pnpm --filter @chappi/shopper-app web:export`
  builds the web app against a test server inside the page (`src/test-server.ts`, the contract
  mock): sample data, nothing sent anywhere, fresh data on each load, a "Test version" bar, and
  sign-in with 08030000002 and code 246810. It is live at chappi.store/app/, unlinked and not
  indexed. Replace it with the real web app once production is up.
- **Web app.** `EXPO_PUBLIC_API_URL=<api> pnpm --filter @chappi/shopper-app web:export` builds
  into `dist-web/` for `/app` (`experiments.baseUrl`), with the Home Screen name, icons and
  manifest from `public/`. Copy it into the Website repository's `public/app/` and set
  `"web": { "url": "/app/" }` in its `public/downloads.json`. On the web, messages use the
  browser's alert and the session is kept in the site's own storage (`src/platform.ts`).
- **Android file.** `eas build -p android --profile apk-production` (or `apk-staging`). It is
  signed with the same release key as the Play Store build, so the Play Store version later
  updates it in place and nobody signs in again. Upload the file to a release on the Website
  repository, then write its manifest entry:
  `node scripts/apk-manifest.mjs chappi.apk 1.0.0 <release file address> > android.json`, and
  put its `android` entry into `public/downloads.json`. The page shows the size and SHA-256
  fingerprint.
- **Updates.** A build marked `EXPO_PUBLIC_DISTRIBUTION=website` reads `downloads.json` at
  launch and shows a banner when a newer version is out, opening the download page, or the
  Play Store once `playStoreUrl` is set. Raise `version` in app.json and `APP_VERSION` in
  `src/updates.ts` together for each release.
- The Home Screen icons are drawn from the 101-pixel brand mark; replace them from the vector
  master when it is exported.

