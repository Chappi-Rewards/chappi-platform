# Handoff

## What changed
- U03-1: the ops console shell in apps/ops-console (Next.js 16, React 19), with sign-in, the
  section menu by role, and Support. No contract changes.
- Support inbox, open and resolved, with channel and waiting time; a ticket with the
  conversation, reply, the shop beside it and Resolve with a note for the audit log.
- Registered in the root tests and typecheck (its own tsconfig); .next and next-env.d.ts are
  ignored.

## Decisions
- Webpack build, phone code sign-in until Keycloak, sections by role actions (DECISIONS.md).
- The company dashboard (design ODashboard) is U07; until then the console opens on the first
  section the person may use.

## Open issues
- A page reload signs the person out (the session lives in memory until Keycloak).

## Next task
- U03-2: merchants and shoppers (lists, profiles, notes, status, points history).
