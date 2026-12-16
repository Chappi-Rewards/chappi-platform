# Handoff

## What changed
- T10: rewards posting. After Fraud checks a verified sale, the Ledger posts the store's own
  points to the shopper (paid from the store) and the 0.5% rewards fee to the store, both
  citing the sale, once per sale (ledger.sale_rewards, migration 0028 with database checks).
- Points rate per store: default 1%, 0.5% to 5% (params), set by the owner with
  PUT /v1/stores/{id}/points-rate.
- Receipt: queued in the posting transaction (in-app at once, push by the delivery worker).
- Reversal: Verification.reverseSale publishes sale.reversed; it and a fraud claw-back undo
  the points (unspent ones), the fee and the month's cap figures, once.
- Fraud's outcome events carry the sale total and time. Contract, mock and READMEs updated.

## Acceptance (GATE)
- Done locally, in the end-to-end flow test over HTTP: exact kobo on the shopper, merchant and
  Chappi revenue accounts; ten replays post once; reversal returns every account.
- Open: the same flow on staging (needs T01-2), the staging checks from earlier tasks
  (DECISIONS.md, T01 split), and a person's sign-off. T11 does not start before then.

## Side tasks D01 to D03: app downloads and the shopper app
- D01 download page and Android profiles; D02 app on the new API (sign-in, points, history).
- D03: check-in (1 point a day, 2 after a 10-day streak, engagement-funded, migration 0029),
  GET /v1/stores, the Orders module's shopping list, and the inbox. Screens restored.
- Test version live at chappi.store/app/ on sample data (08030000002, code 246810).
- Open: the Android file needs EXPO_TOKEN; public release waits for Nobus and T10 sign-off.

## Next task
- Held at the T10 gate. Next after sign-off: T11, per the combined order.
