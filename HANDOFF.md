# Handoff

## What changed
- U03-2: merchants and shoppers in the ops console. No contract changes.
- Merchants: search, profile (month's sales, fees against the cap, credit owed, details, cases,
  notes), notes for roles with note_merchants, suspend or reinstate with a reason for
  suspend_merchants.
- Shoppers: search by full phone number, points history; data requests completed with a note.
- Menu: Merchants and Shoppers join Support, shown by role.

## Decisions
- Points adjustments (design OAdjust) wait for a route and the support limit (BACKLOG.md).
- U03-1 changed 28 files, over the 25-file limit; later U03 tasks are split before building.

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U03-3: fraud cases (list, case, hold, actions and their approval).
