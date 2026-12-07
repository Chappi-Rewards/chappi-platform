# Handoff

## What changed
- U02-1: the field app shell in apps/field-app, with sign-in, Today, the shop visit and Me.
  U02 is split: 1 shell, 2 onboarding, 3 follow-ups, audits and kit, 4 team and city views.
- Sign-in by phone code; a non-field account is refused and signed out.
- Today: progress, bonus and the day's plan; a new shop opens its visit with the outcome
  (owner not in, or not interested with a reason).
- Me: role, areas, onboarding against target, audits, bonus earned and pending.
- Registered in the root test script and tsconfig.interfaces.json.

## Decisions
- A separate Expo app for the field team; phone code sign-in for now (DECISIONS.md).
- Tabs show only screens that exist; Onboard, Follow-up and Audits arrive in U02-2 and U02-3,
  and the Start onboarding button appears with U02-2.

## Open issues
- Not yet run on a physical phone by the project owner.

## Next task
- U02-2: onboarding in four steps (shop details, owner's own setup, photo and location, kit and
  test sale) and finish.
