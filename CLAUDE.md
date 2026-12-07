# Chappi platform: rules for every session

## Scope
1. Build only what the current task prompt lists. Nothing else.
2. Anything useful but not in the prompt goes in BACKLOG.md as one line. Never in code.
3. Do not refactor, rename or reformat code outside the files the task touches.
4. Do not add a dependency unless the prompt names it. If you believe one is needed, stop and say why.
5. No placeholder logic, TODOs or commented-out code in a finished task. Unfinished work goes in BACKLOG.md.

## Context
6. Read only: this file, the spec slices the prompt names, the README of each module you touch, and HANDOFF.md.
7. Never load the whole spec. Never read other modules' internal files.
8. If you need information the named files do not hold, stop and ask. Do not guess or invent requirements.

## Size
9. A task changes at most 25 files and about 1,500 lines, excluding tests and generated code.
10. If the task cannot fit, stop, propose a split in HANDOFF.md, and build nothing further.

## Architecture
11. One NestJS module per service in apps/api/src/modules/<service>. Each has its own database schema, defined in apps/api/db/migrations. Never edit an applied migration; add a new numbered file, with a database check for any new rule.
12. A module may call another only through that module's public interface (index.ts) or by consuming its events. The boundary lint fails the build otherwise.
13. Every change to a record publishes an event through the outbox, in the same transaction.
14. Only the Ledger module changes balances. Other modules request postings.
15. All money is an integer number of kobo. No floats, no decimals, anywhere. Every point carries its funder; no code path issues unfunded points.
16. Every write endpoint takes an Idempotency-Key header.
17. Prices, fees, caps and limits come only from packages/config/params.ts. Never hard-code them.
18. Partners are reached only through an adapter interface, with a fake adapter for tests.

## Quality
19. Write tests first for Ledger, Verification, Campaigns and Fraud. Line coverage of 90% or more in those modules, 75% elsewhere.
20. Every endpoint is in the OpenAPI contract in packages/contracts, and generated clients are regenerated.
21. Lint, type check, tests and the boundary check must pass before you finish.

## Finish
22. Update the module README if its interface changed.
23. Write HANDOFF.md: what changed, decisions taken, open issues, next task ID. 30 lines at most.
24. Open one pull request titled "T<id> <name>" and merge it once every CI check passes; the project owner reviews merged work. Then take the next task on a fresh branch.
25. If acceptance checks fail twice after fixes, stop and report. Do not widen the scope to make them pass.
