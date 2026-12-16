# Handoff

## What changed
- T10 rewards posting: after the fraud check, the Ledger posts the store's points to the
  shopper and the 0.5% rewards fee, once per sale; reversal and claw-back undo both
  (migration 0028). Points rate per store, default 1%, 0.5% to 5%.
- Shopper app (D01 to D03, U06a to U06e): rebuilt on the pilot design, every design screen;
  test version at chappi.store/app/ (08030000002, code 246810, PIN 1357). EXPO_TOKEN pending.
- T19 pickup orders (API): place, list, get, accept, ready, handover (a verified online sale),
  cancel, and the 10-minute expiry worker; migration 0030.

## Gate
- T10 staging flow and sign-off still open (needs Nobus, T01-2). Work continues past it on the
  owner's instruction (DECISIONS.md, T19).

## Open
- Order payments (transfer account, points, ledger hold and release) are T11, next.
- Two contract routes (getOrderPayment, payOrderWithPoints) have no API yet (BACKLOG.md).
- 93 contract routes had no API before T19; the build order is in DECISIONS.md and BACKLOG.md.

## Next task
- T11 Payments, starting with order payments and the Payrep adapter, then T13 Bills.
