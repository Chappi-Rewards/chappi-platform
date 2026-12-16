# Shopper app

The current Chappi shopper app (Expo SDK 58), brought in by T02A from
Chappi-Rewards/mobile-app at commit 86d90cb, and upgraded in T20. App ID: `store.chappi.app`.

## Run

```sh
EXPO_PUBLIC_API_URL=https://... pnpm --filter @chappi/shopper-app start
```

The app talks to the Chappi API at `EXPO_PUBLIC_API_URL` (`src/api.ts`): sign-in by phone
code, the profile and points balance, points history, the sale QR claim and sign-out. It keeps
the session (a short token and a one-use refresh token) and renews it once when the token
expires; a session saved by the old app means signing in again. Every write carries an
`Idempotency-Key`. After a claim, the sale is verified at once and its points show a few seconds
later, once the fraud check has run, so the app refreshes the balance after 4 seconds.

The old backend's daily check-in, shop list, shopping list and notification inbox have no
route on the API. They are out of the app until the shopper app upgrade (U06) brings them back
on the new routes; the Stores tab says the map of shops opens soon.

## Builds

`eas.json` has three profiles: development, staging and production. Each reads
`EXPO_PUBLIC_API_URL` from its environment in the Chappi organisation's Expo project
(development, preview and production), so no address is in the code. The staging profile points
at the staging API once T01-2 brings it up. Linking the project (`eas init`, which writes the
project ID into app.json) needs the Chappi Expo organisation and is done by its owner.

## Flags

`src/flags.ts` keeps parts of the current app out of staging and public builds. All are off.
A development build may turn one on for testing with `EXPO_PUBLIC_FLAG_<NAME>=on`:

| Flag | Variable | Hides |
| --- | --- | --- |
| missions | EXPO_PUBLIC_FLAG_MISSIONS | Missions quick action and screen |
| placeholderPages | EXPO_PUBLIC_FLAG_PLACEHOLDER_PAGES | Security, Support, Privacy, Terms |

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

