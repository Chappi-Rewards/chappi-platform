# Handoff

## What changed
- U00-2c: Storybook for packages/ui, built in CI on every pull request (`pnpm storybook:build`).
- One story per component showing ready, loading, empty, error and offline side by side, plus
  pills and stickers, and a Language switch demo screen.
- A toolbar language switcher with every installed pack and a Pseudo pack generated from English,
  which exposes any word written outside a language pack.
- Storybook loads Poppins and Lato; the dependencies are recorded in DECISIONS.md.

## Decisions
- U00-2 split into U00-2a (#13), U00-2b (#14) and U00-2c (this PR), each within the size limit.
- The Pseudo pack lives only in Storybook's preview; apps ship English and Hausa.
- Storybook output (`storybook-static/`) is ignored by git; CI only checks that it builds.

## Open issues
- Saving the language against the account needs an Identity profile field (BACKLOG).
- U00-3 needs expo and react-native approved; U00-4 builds the mock API.

## Next task
- Review U00-2c after U00-2b merges; then U00-3 mobile components.
