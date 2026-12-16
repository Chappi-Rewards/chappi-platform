# Handoff

## What changed
- T10: rewards posting. After Fraud checks a verified sale, the Ledger posts the store's own
  points to the shopper (paid from the store) and the 0.5% rewards fee to the store, both
  citing the sale, once per sale (ledger.sale_rewards, migration 0028 with database checks).
- Points rate per store: default 1%, 0.5% to 5% (params), PUT /v1/stores/{id}/points-rate.
- Receipt: queued in the posting transaction (in-app at once, push by the delivery worker).
- Reversal: Verification.reverseSale publishes sale.reversed; it and a fraud claw-back undo
  the points (unspent ones), the fee and the month's cap figures, once.
- Fraud's outcome events carry the sale total and time. Contract, mock and READMEs updated.

## Acceptance (GATE)
- Done locally, in the end-to-end flow test over HTTP: exact kobo on the shopper, merchant and
  Chappi revenue accounts; ten replays post once; reversal returns every account.
- Open: the same flow on staging (needs T01-2), the staging checks from earlier tasks
  (DECISIONS.md, T01 split), and a person's sign-off. T11 does not start before then.

## Side tasks D01 to D03, and U06a
- D01 to D03: download page, app on the new API, check-in, stores, shopping list, inbox; test
  version at chappi.store/app/ (08030000002, code 246810).
- U06a: shopper app rebuilt on the pilot design (owner's decision, DECISIONS.md): sign-in,
  code, language, home, check-in, notifications, points, scan, give number, Me.
- U06b: shops, shop page, basket, pickup orders (status, code, cancel, My orders), and the
  shopping list (walk in, or order it from a chosen shop).
- U06d: offers, bills with points and PIN, PIN, help and chat. U06e: every remaining design
  screen; two order payment routes are contract and mock only (BACKLOG.md). EXPO_TOKEN pending.

## Next task
- Held at the T10 gate. Next after sign-off: T11, per the combined order.
