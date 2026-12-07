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

## Decisions
- A check-in day is the Lagos calendar day, as for payouts.

## Open issues
- None new. Building check-in and the list is in BACKLOG.md for U06.

## Next task
- Review #35, #36, #37, then this; then U00-4o field operations and city launches.
