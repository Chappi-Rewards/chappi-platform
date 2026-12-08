# Handoff

## What changed
- T07-1: the Notifications module. `send(recipient, template, data, channels)` tries channels
  in order, giving each the template's timeout (5 seconds for codes), and logs every message
  and every attempt with its final status. Secret fields (codes) are stored masked; phones
  only as a keyed hash.
- Adapters per channel are chosen at startup (`NOTIFY_*_ADAPTER`); only fakes so far, refused
  in production. Identity supplies contacts.
- Sign-in codes can go through it (`SEND_CODE_ADAPTER=notifications`): SMS, then WhatsApp. A
  code that reaches no channel answers 503 code_not_sent and can be asked for again at once.
- Acceptance: with push failing or silent, a code reaches SMS within 6 seconds in the tests.

## Decisions
- DECISIONS.md, Notifications (T07): split, what "takes" means, templates in code, codes by
  SMS then WhatsApp.

## Open issues
- No live provider yet: Termii, Africa's Talking, WhatsApp Cloud API, FCM and APNs need
  accounts and keys (T07-2), kept in GitHub Actions secrets and the staging secrets store.
- Push tokens are not stored yet, so push reaches no one until T07-2.

## Next task
- T07-2: live adapters (Termii SMS with Africa's Talking as fallback, WhatsApp Cloud API, FCM,
  APNs), push token registration, delivery receipt webhooks.
