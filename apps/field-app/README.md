# Field app

Chappi Field: the Android app for field agents, supervisors and city managers, built with Expo
SDK 58 on React Native 0.88 like the merchant app. Screens come from the approved design
(Field agent app page) and use `packages/mobile-core` and the language packs (`field.*` keys).

## Run it on a phone

1. From the repository root: `pnpm install`.
2. `pnpm --filter @chappi/field-app start`, then scan the QR code with Expo Go.
3. Sign in with `0803 000 0021` (Yusuf Adamu, agent), `0803 000 0022` (Halima Danjuma,
   supervisor) or `0803 000 0023` (Zainab Umar, city manager), and the code `246810`.

Mock mode is the default: the whole API runs inside the app with sample data.
`EXPO_PUBLIC_API_MODE=live` and `EXPO_PUBLIC_API_URL` point it at a real API.

## What it does so far (U02-1)

- Sign in by phone code; only field staff get in.
- Today: the agent's areas, onboarded today and this month against target, bonus earned, and
  the day's plan. A new shop opens its visit: owner, phone ending, source, and the outcome
  (owner not in, or not interested with the reason).
- Me: role, areas, onboarded against target, audits done, and the month's bonus earned and
  pending.
- Back on every inner screen and the phone's back button, from a typed `PARENT` map.

## Code

- `src/session.ts` and `src/field.ts` hold the logic, tested in `src/field.test.tsx` against the
  in-app API; screens in `src/screens` only show it.
- `src/ui.tsx` and `src/phone.ts` are copies of the merchant app's (BACKLOG.md: move to
  mobile-core).
