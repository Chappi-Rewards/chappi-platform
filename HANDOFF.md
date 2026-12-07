# Handoff

## What changed
- Pace and hosting decisions (DECISIONS.md): tasks up to about 1,500 lines, merged once CI
  passes; Nobus Cloud in Lagos replaces MTN Cloud in docs/spec.
- U00-4q: the rest of the field agent app in the contract and mock, from the approved designs
  (Not interested, Kit, Kit requested, Follow-up, Shop follow-up, Audits, Audit, Team, Agent, City).
- FOLLOW_UP_VISIT_DAYS (7 and 14), confirmed by the project owner, is in the operating model,
  docs/spec and params.ts. Follow-ups list each new shop's next visit; a missed day stays due.
- A field shop's first verified sale (a sale or a handed-over order) activates it and earns the
  agent's bonus once. Today's plan now adds follow-ups and audits due.
- A follow-up visit can ask for support, which opens a ticket in the support inbox. An audit needs
  at least one photo; traffic that looks wrong opens a field_audit fraud case for ops.
- Kit requests are refused beyond what the hub holds, counting requests not yet collected.
- New roles: field_supervisor (team view, ride-alongs for her own agents, audited) and
  city_manager (the field month and hubs of her own city only).

## Decisions
- The follow-up list covers shops up to the last follow-up day, as the design's 14 days does.
- City managers use the ops field routes, limited to their city, rather than new routes.

## Open issues
- Hosting: confirm Nobus managed PostgreSQL failover and Lagos-only backups (BACKLOG.md).

## Next task
- U01, the merchant app, against the mock; U02 and U03 follow.
