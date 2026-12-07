# Handoff

## What changed
- U03-7: the settings view in the ops console. No contract changes.
- Settings (every ops role): each role, how many people hold it and what it can do, worded from
  the language pack; the launch parameters, read-only.

## Decisions
- Parameters stay read-only in the console: they change only through a reviewed change to
  packages/config/params.ts.
- Role editing and exports still wait for routes (BACKLOG.md).

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U05: supplier portal for distributors.
