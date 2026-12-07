# Handoff

## What changed
- Daily check-in rule, decided by the project owner: 1 point a day, then 2 points a day once a
  shopper has checked in 10 days in a row, while the streak lasts; a missed day starts again at 1.
- Funded by a new Chappi engagement budget, so no check-in point is unfunded.
- Added to the operating model (launch parameters and money rules), docs/spec/params.md and
  model.md, params.ts (CHECK_IN_DAILY_POINTS, CHECK_IN_STREAK_DAYS, CHECK_IN_STREAK_DAILY_POINTS,
  CHECK_IN_POINTS_FUNDER) and its test, and DECISIONS.md.
- The approved design has the check-in and the shopping list with expected points (SCheckIn,
  SCheckInStreak, SList, SListStore).
- U00-4n: the support inbox and read-only settings in the contract and mock, from the approved
  Ops console designs (Support, Ticket, Settings, Role).
- A merchant, shopper or distributor opens a ticket in the app or portal and follows only their
  own. Support sees open tickets longest waiting first, with the store's last sale and today's
  sales, replies (which stops the waiting clock) and resolves with a note in the audit log.
- Settings lists every parameter in params.ts and each ops role with its people and actions.

## Decisions
- A check-in day is the Lagos calendar day, as for payouts.
- U00-4n was split, because support, settings, field and cities came to more than 800 lines.
  U00-4o: field operations (agents, onboarding and activity, audits, ride-alongs, hubs and kit
  stock) and city launches (checklist, with the two-distributor launch condition as a parameter).
  U00-4p: the field agent app's own writes (onboarding, visits, audits, kit requests, sync).
- The asker writing on a resolved ticket reopens it, as on WhatsApp; support cannot write on it.
- The ticket view shows sales today rather than offline sales, because sales carry no offline mark.
- Brands open no tickets yet; Brand Hub has no help screen in the design.

## Open issues
- None new for check-in. Building check-in and the list is in BACKLOG.md for U06.
- Two values in the designs are not in the operating model; both are in BACKLOG.md.

## Next task
- Review #35, #36, #37, then this; then U00-4o field operations and city launches.
