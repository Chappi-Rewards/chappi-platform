# Handoff

## What changed
- Pace and hosting decisions (DECISIONS.md): tasks up to about 1,500 lines, merged once CI
  passes; Nobus Cloud in Lagos replaces MTN Cloud in docs/spec.
- Rollout benchmarks removed from docs/spec, the build prompts and the designs, by the project
  owner's decision; city launches stay unordered (DECISIONS.md).
- U00-4p: the field agent's own day in the contract and mock, from the approved field app designs
  (Today, Visit, Onboard steps 1 to 4, Onboarding done).
- Today: planned shops in time order, shops onboarded today and this month against the target, and
  bonus earned and pending (SHOP_ACTIVATION_BONUS_KOBO per shop). Prospects carry where they came
  from, including a distributor rep's referral.
- Onboarding: shop details, then the owner sets up their own app (the agent sees only the bank's
  identity result), then photo, location and landmark, then kit and best sellers. Finishing puts
  the shop live in Offers and stock and the ops merchant list, and takes the kit from the bag.
  An onboarding resent from an offline phone returns the same record; an owner's phone already in
  use is refused, and kit the bag does not hold is refused.

## Decisions
- U00-4p was split to stay near 800 lines: visit outcomes, kit and requests, follow-ups,
  audits, and the supervisor and city manager views are U00-4q.
- The mock plays the shop owner and the agent's test purchase, so the flow runs end to end.
- Finishing checks that each step was recorded, not which kit was placed; the design's checklist
  is not a rule in the operating model.

## Open issues
- The design's follow-up reminders on day 7 and day 14 have no rule yet; in BACKLOG.md.

## Next task
- Review this; then U00-4q: visit outcomes, kit, follow-ups, audits, team and city views.
