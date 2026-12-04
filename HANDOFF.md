# Handoff

## What changed
- Added the T00 documents: AGENTS.md and CLAUDE.md (the rules file, word for word), empty BACKLOG.md and DECISIONS.md, and docs/spec/ split from the Chappi operating model (11 slices plus 10 flows, each under 400 lines, copied word for word).
- docs/spec/current-backend-map.md does not exist yet. T02A writes it.
- Diagrams in the source document are not text. Where one stood, the slice holds a line starting "[embedded content:" that names it.

## State of the build
- Done and checked in CI: apps/api/db (database package, 53 checks plus the concurrency test, db-check workflow) and infra/mtn (terraform validate and Ansible syntax, infra-check workflow).
- Not started: the rest of T00 (pnpm and Turborepo workspace in the fixed layout, packages/config/params.ts, lint and TypeScript settings, the dependency-cruiser boundary check), and T02 onwards.
- The legacy folders (chappi-app, chappi-backend, chappi-brand-hub, chappi-website) are the current app. T02A brings them in; until then no task changes them.

## Open issues
- T05 depends on T02 (module skeleton, outbox, contracts), T02A, T03 (roles for the review queue) and T04 (Ledger). Its search acceptance check runs on staging, which needs T01.

## Next task
T00: finish the workspace, params.ts and the boundary check. Do not change the files listed above. Then T01 and T02 in order.
