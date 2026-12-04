# Handoff

## What changed
- T00 documentation import was merged in two pull requests.
- Added fixed-layout app and package READMEs without moving the database, infrastructure or legacy applications.

## Decisions
- T00b was split to respect the 15-file limit. This layout-only PR changes 13 files.
- T00b-2 must independently respect the limit and run all T00 acceptance checks.

## Open issues
- No pnpm/Turborepo workspace, parameters or shared tooling have been built yet.
- Database and infrastructure workflow PRs are separate from these layout changes.
- T05 and later tasks remain blocked by their documented prerequisites.

## Next task
- After this PR is reviewed and merged, start T00b-2 from main.
