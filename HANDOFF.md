# Handoff

## What changed
- T02A: the current shopper app is in apps/shopper-app (Expo SDK 58), from
  Chappi-Rewards/mobile-app at commit 86d90cb, with the app ID store.chappi.app.
- Flags (all off) hide check-in earning, Missions and the placeholder Security, Support,
  Privacy and Terms pages. The old "10 points = ₦1" and "₦10 earns 1 point" texts are gone;
  the point value comes from POINT_VALUE_KOBO.
- docs/spec/current-backend-map.md maps every old route and table to its new module and task,
  and gives the balance conversion from the stored half points.

## Decisions
- The backend is JavaScript, so it is ported in T03 and T08, not moved (DECISIONS.md).
- App.tsx is exempt from the language-pack lint rule until T20 rewrites it.

## Open issues
- The brought-in app has no Lottie moments, reduced-motion support or tests, which the spec
  says exist; built new in T20 unless the developer has a newer copy.
- The database export from the original developer is still needed for T10A.
- Not done in T02A, in BACKLOG.md: moving shared parts into mobile-core, and linking the
  Chappi Expo project and installing a development build (needs the Expo organisation owner).
- eas.json reads the API address per environment; staging waits for T01-2.
- mobile-app branch dev1 holds a committed Firebase admin key; it must be rotated.

## Next task
- T03: Identity (sign-in, sessions, roles), porting the current sign-in rules.
