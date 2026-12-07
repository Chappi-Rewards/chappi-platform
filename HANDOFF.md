# Handoff

## What changed
- U03-6: field and cities in the ops console, completing U03. No contract changes.
- Field: each city's month, agents and hubs' kit; an agent's month and ride-alongs
  (assign_ride_alongs).
- Cities: launch status, distributors signed, team and checklist progress; each city's
  checklist ticked with a note (complete_launch_checklist).
- Field and Cities show to every ops role; a section with no needed action is open to all.

## Decisions
- Not built, waiting for routes (BACKLOG.md): ops distributors (designs ODistributors,
  ODistributor, ODistributorAdd), ops campaigns, settings and role editing beyond the read-only
  settings, exports. The company dashboard is U07.

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U05: supplier portal for distributors.
