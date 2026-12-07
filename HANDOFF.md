# Handoff

## What changed
- U03-5: catalogue review in the ops console. No contract changes.
- Waiting submissions with the shop that sent them; approve as new, merge into a live product
  with the same barcode or brand, or reject with a reason the shop sees.
- Catalogue shows in the menu for roles with review_catalogue (support, admin).

## Decisions
- Ops campaign screens (designs OCampaigns, OCampaign, OCampaignSetup, OApproval) are not
  built: campaign routes are for brands only, and ops campaign review needs routes designed
  first (BACKLOG.md).

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U03-6: distributors, field, cities and the launch checklist.
