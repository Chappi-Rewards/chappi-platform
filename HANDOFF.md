# Handoff

## What changed
- U00-4i: campaigns meet sales, following campaign flow steps 3 to 6 and in-store sale steps 7
  and 8. Matched stores are invited and join in one tap; a tenth sit out as the holdout, never the
  same store twice in a row for a brand.
- A verified sale or handed-over order of a campaign product earns brand points per unit, within
  the per-shopper daily and weekly unit limits; the store's bonus is held for BONUS_HOLD_DAYS; the
  brand pays the buyer fee once per shopper per campaign per day. Sale gains `brandPointsEarned`.
- A campaign that cannot cover the next reward stops as exhausted and returns what is left.
- Results: units, buyer-days, new and repeat shoppers, by day and by area, each withheld below
  PRIVACY_AGGREGATE_MIN_SHOPPERS shoppers; spend, rewards, bonuses and fees always shown.
- Shoppers see live offers and the stores giving them.
- Fix from U00-4e: a released bonus was counted in every later payout; it is now paid once,
  on the day its hold ends.

## Decisions
- Areas are grouped by the store's area name; the map view groups the same way.
- Placement attribution (PLACEMENT_ATTRIBUTION_DAYS) belongs to promoted listings, not this slice.

## Open issues
- Seeded campaign history for Brand Hub demos (a campaign on day 12) would help U04 (BACKLOG).

## Next task
- Review U00-4i after U00-4h (#31); then U00-4j distributor extras, fraud, support, field and ops.
