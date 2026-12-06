# Handoff

## What changed
- T02 fix: Vitest now runs test files one at a time (`fileParallelism: false`).

## Decisions
- The event relay and tracing integration tests share one PostgreSQL database and one Redis, and
  their relay workers read the same outboxes. Run in parallel with other files, they timed out
  or missed events: on #14, #20 and #23 (twice), always passing on another run. The failures grew
  as the workspace gained test files. Running files serially removes the interference; the unit
  suite still runs in about six seconds.

## Open issues
- If a timeout recurs with serial files, the next step is a separate database per test file.

## Next task
- Merge this, then #23 (U00-4c) and #24 (U00-4d); then U00-4e wallet, payouts, statements,
  bills and credit.
