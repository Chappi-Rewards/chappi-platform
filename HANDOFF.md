# Handoff

## What changed
- T04-3: points in the Ledger module. issuePoints() debits the funder (merchant payable,
  brand wallet or launch budget), credits the shopper's points account for that funder and adds
  a lot that matches the credit, expiring in 12 months. spendPoints() goes only through
  ledger.spend_points (soonest-expiring first, locked, overspend refused) and debits each
  funder's points account. expirePoints() returns expired points to their funders.
- checkPointsGap() records points outstanding against funded cash and publishes
  ledger.points_gap on a difference. GET /v1/me/points gives the shopper points and value.
- T04 Ledger is complete: postings, fees and cap, points. Coverage 100% of lines.
- Tested: five spends racing for 100 points, three succeed and none overspends.

## Decisions
- DECISIONS.md, Ledger (T04): the gap check waits for the partner's reserve figure (T11).

## Open issues
- No worker runs the hourly gap check or daily expiry yet (BACKLOG.md).
- On a database used for many local runs, events.integration's replay from 1970 can exceed its
  1,000 relay rounds; CI uses a fresh database, where everything passes.

## Next task
- T05: Catalogue (master catalogue, barcode lookup, submissions and review).
