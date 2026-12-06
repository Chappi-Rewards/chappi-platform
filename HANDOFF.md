# Handoff

## What changed
- docs/spec copied again, word for word, from the current operating model and its Platform
  specification and Partner register tabs. Eleven files changed:
  - flows/in-store-sale: a payment step (POS terminal link or matched transfer) is now step 5;
    later steps renumber, and flows/online-order now continues from step 6, the fraud check.
  - flows/credit: step 4, Chappi Partner Store qualification and growth credit.
  - model: new sections on Partner Stores, brand marketing and agencies, the northern launch
    and distributors as the logistics layer.
  - params: Partner Store qualification and standard, growth credit, campaign holdout and
    placement attribution window.
  - revenue: supply chain view, managed campaigns, sales lift studies, ARCON and FCCPC filing.
  - players, services, partners, stack: store-level prices for brands where the merchant
    agrees, POS terminal adapters in Payments, Abuja counsel and print, hiring pool in Nigeria.
- Payouts now run daily, including weekends and holidays; the mock pays on the next calendar day.

## Decisions
- Section titles and order follow each file's Source line; model.md's Source line now lists the
  four new sections.
- New launch parameters are not yet in params.ts; the tasks that use them add them (BACKLOG).
- No holiday calendar is needed for payouts; reconciliation breaks remain a working-day task.

## Open issues
- None from the refresh. MTN Cloud remains in its Lagos region; that is the data centre.

## Next task
- Review; then U00-4g credit, built from flows/credit.md and the new params.
