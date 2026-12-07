# Handoff

## What changed
- U02-3: follow-ups, audits and kit in the field app. No contract changes.
- Follow-up tab: shops split by first sale with bonus earned and pending; a shop's visit shows
  app opens, sales and products added, and records what happened.
- Audits tab: due audits by kind; three yes-or-no checks, shelf photos (up to
  AUDIT_MAX_PHOTOS, a new param) and a note; wrong-looking traffic opens a fraud case.
- Kit from Me: the bag's counts and a request to the hub.
- Today's plan items now open their own work. Photo upload moved to photos.ts, shared by
  onboarding and audits.

## Decisions
- The design's Call the owner button waits for the owner's number to be shown to agents; the
  API gives only its last four digits (BACKLOG.md).

## Open issues
- Not yet run on a physical phone by the project owner.

## Next task
- U02-4: supervisor team view, agent detail with ride-along, city manager view, and offline
  sending of field work.
