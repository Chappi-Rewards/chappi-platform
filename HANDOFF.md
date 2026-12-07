# Handoff

## What changed
- U02-5: field work offline, completing U02. No contract changes.
- Visit outcomes, follow-up visits and audits that cannot reach Chappi are kept on the phone
  (expo-sqlite), with photos taken offline, and sent oldest first at sign-in and every
  FIELD_WORK_SYNC_RETRY_SECONDS (new param). Each job has its own key and each photo a key from
  it, so a job sent twice is recorded once. Refused work moves to its own list.
- Screens: Saved on this phone, Sync (from Me and the badge above the tabs) and All sent.

## Decisions
- Onboarding stays online: the owner's setup and the bank's check need a connection anyway.

## Open issues
- Not yet run on a physical phone by the project owner.

## Next task
- U03: ops console UI.
