# Handoff

## What changed
- T10 rewards posting: after the fraud check, the Ledger posts the store's points to the
  shopper and the 0.5% rewards fee, once per sale; reversal and claw-back undo both
  (migration 0028). Points rate per store, default 1%, 0.5% to 5%.
- Shopper app (D01 to D03, U06a to U06e): rebuilt on the pilot design, every design screen;
  test version at chappi.store/app/ (08030000002, code 246810, PIN 1357). EXPO_TOKEN pending.
- T19 pickup orders (API): place, list, get, accept, ready, handover (a verified online sale),
  cancel, and the 10-minute expiry worker; migration 0030.
- T11a order payments: one-time transfer account (fake partner), signed callbacks, points with
  the PIN, settlement less commission at handover, refunds on cancel; migration 0031.
- T13 bills: billers, purchases with points and the PIN or from a store's payout, Chappi's 1%,
  electricity tokens, fake aggregator; migration 0032.
- Support tickets: open, reply, my tickets, ops inbox and detail, resolve into the audit log
  (shared `recordAudit`); migration 0033.
- T22 campaigns: set-up, certificate, brand wallet funding by transfer, launch with setup fee
  and holdout, store joins, shopper offers, rewards on cleared sales, bonus hold, results;
  migration 0034. Ledger fix: account IDs opened in a rolled-back transaction are not cached.
- Staging: Docker image and Render Blueprint (`render.yaml`, infra/staging) until Nobus is
  live; tester sign-in codes (STAGING_TEST_PHONES, refused in production).

## Gate
- T10 staging flow and sign-off still open (needs Nobus, T01-2). Work continues past it on the
  owner's instruction (DECISIONS.md, T19).

## Open
- The Payrep adapter needs Payrep's API documentation and keys (BACKLOG.md).

## Next task
- Data requests, paying a sale with points, then merchant money.
