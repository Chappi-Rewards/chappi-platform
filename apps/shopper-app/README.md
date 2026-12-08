# Shopper app

The current Chappi shopper app (Expo SDK 58), brought in by T02A from
Chappi-Rewards/mobile-app at commit 86d90cb, and upgraded in T20. App ID: `store.chappi.app`.

## Run

```sh
EXPO_PUBLIC_API_URL=https://... pnpm --filter @chappi/shopper-app start
```

The app talks to the API at `EXPO_PUBLIC_API_URL`. Until T03 and T08 port its routes, it
expects the current backend's routes (docs/spec/current-backend-map.md).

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
| checkInEarning | EXPO_PUBLIC_FLAG_CHECK_IN_EARNING | Daily check-in card (unfunded points) |
| missions | EXPO_PUBLIC_FLAG_MISSIONS | Missions quick action and screen |
| placeholderPages | EXPO_PUBLIC_FLAG_PLACEHOLDER_PAGES | Security, Support, Privacy, Terms |

## Interface

`src/points.ts`: `pointsFor(naira)` and `POINT_VALUE_TEXT`, from `POINT_VALUE_KOBO`.
