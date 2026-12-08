# Handoff

## What changed
- T07-2: live providers in the Notifications module: Termii SMS (DND route), Africa's Talking
  SMS, Meta WhatsApp Cloud API (approved authentication template for codes) and FCM v1 push
  for Android and iPhone. Each is tested against the requests and answers its documentation
  gives.
- src/adapters.ts is the one place providers are chosen; SMS runs as a chain, Termii then
  Africa's Talking. A missing key stops startup with its name.
- Identity: PUT /v1/me/push-token stores a phone's token (encrypted, found by hash, moved
  with the phone); the contact book returns them. Migration 0020 with a database check.

## Decisions
- DECISIONS.md, Notifications (T07): FCM carries iPhone push; SMS provider chain; WhatsApp
  templates only.

## Open issues
- Going live needs the partner keys in the secrets store: Termii (sender ID on DND), Africa's
  Talking, WhatsApp (phone number ID, token, approved code template), a new Firebase service
  account, and the APNs key uploaded to Firebase.
- Delivery receipts and the apps registering push tokens are in BACKLOG.md.

## Next task
- T04: Ledger (double-entry postings, balances, point lots and expiry), tests first.
