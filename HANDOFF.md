# Handoff

## What changed
- U01-4c: Me, shop details, language and alerts in the merchant app, completing U01.
- Me: owner and shop, shop details, credit, language (kept on the phone and saved to the
  account with PUT /v1/me/language), help and sign out. Home links to Me and Alerts.
- Alerts gathered from the shop's own records: new orders, accepted restock deliveries, sales
  waiting to send, unjoined brand campaigns (join in one tap) and the last payout.
- Back navigation: a Back control on every inner screen and the Android back button, from one
  PARENT map whose type requires a parent for every screen that is not a tab. Earlier inner
  screens had none.

## Decisions
- Staff, the shop QR, POS linking and owner identity are left out: no routes yet (BACKLOG.md).
- Campaign joining is tested in the contract tests; the sample shop has no live campaign.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U02: field app UI.
