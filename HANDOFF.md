# Handoff

## What changed
- U00-3c: a mobile Storybook for packages/mobile-core, rendered through react-native-web in a
  390 point phone frame and built in CI with the web one (`pnpm storybook:build`).
- Stories show Button, Field, Card and StateView in all five states, a 500-row virtualised list,
  every sync status, pills and stickers, and a language switch demo screen.
- The mobile Storybook reuses the web preview: same language toolbar and Pseudo pack.

## Decisions
- U00-3 split into U00-3a (#16), U00-3b (#17) and U00-3c (this PR).
- @storybook/react-native-web-vite is the React Native adapter of the approved Storybook.
- Vite's path plugin logs parse warnings for the legacy chappi-app and chappi-business
  tsconfig files; they do not affect the build and go when T02A moves those apps.

## Open issues
- react-native-web (#16) awaits the owner's approval.
- Image upload limits need values in packages/config/params.ts (BACKLOG).
- Saving the language against the account needs an Identity profile field (BACKLOG).

## Next task
- Review U00-3c; then U00-4 contracts, fixtures and the mock server.
