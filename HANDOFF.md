# Handoff

## What changed
- Rollout benchmarks removed from docs/spec, the build prompts and the designs, by the project
  owner's decision; city launches stay unordered (DECISIONS.md).
- U00-4o: field operations and city launches in the contract and mock, from the approved Ops
  console designs (Field, Agent, Cities, City launch) and the field app's team and city views.
- Field: each city's month (visits, shops onboarded, shops with a first verified sale, audits done
  and due) adds up from its agents. An agent shows target, visits today, activation bonus earned
  (SHOP_ACTIVATION_BONUS_KOBO per activated shop) and any ride-along, which the field lead books
  from today on, audited.
- Hubs list kit stock (QR stands, shelf strips, door stickers); an item below its reorder level
  is flagged low.
- Cities: launch month, distributors signed against CITY_LAUNCH_MIN_DISTRIBUTORS (new, from the
  operating model's launch condition), hubs, team and the ten-item launch checklist. The field
  lead ticks items with a note, audited; the distributor item is refused below the minimum, and
  the hub item without a hub.

## Decisions
- The design's "verified sale within 14 days" has no rule in the operating model, so the contract
  counts shops with a first verified sale, the event that pays the activation bonus.
- The field lead is ops_admin until the field roles arrive with the field agent app (U00-4p).

## Open issues
- None new.

## Next task
- Review this; then U00-4p, the field agent app's own writes (onboarding, visits, audits, kit
  requests, sync) and the supervisor and city manager roles.
