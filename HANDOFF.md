# Handoff

## What changed
- U01-4b: bills and help in the merchant app. No contract changes.
- Bills and airtime from the Wallet tab: choose the kind and biller, the number in that
  biller's format, whole naira within its limits; paid from the next payout. A biller failure
  shows as not completed, with nothing taken.
- Help from Home: four common answers whose figures come from params.ts (payout timing, fees and
  the cap, points not given, offline sales), and a support chat built on support tickets.

## Decisions
- Support runs in the app as a ticket conversation. The design's WhatsApp and call buttons wait
  for a confirmed support number (BACKLOG.md).
- The design's PIN question is left out until PINs exist.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-4c: Me (shop details, language, help, sign out), shop QR and alerts.
