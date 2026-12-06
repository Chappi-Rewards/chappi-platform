# Handoff

## What changed
- U00-3a: packages/mobile-core becomes the React Native package `@chappi/mobile-core`.
- A React Native theme from the shared tokens, with one font family per weight so Android never
  falls back to the system font.
- `Button`, `Field`, `Card`, `StateView` and `Pill` for mobile, with the same five states and
  rules as the web; the language hooks are shared with packages/ui.
- Component tests render through react-native-web.

## Decisions
- U00-3 is split: U00-3a mobile base (this PR); U00-3b virtualised list, sync status, offline
  queue, image compression adapter, language picker and the mobile Storybook.
- The project owner approved expo and react-native. react-native-web is also needed, to test
  React Native components and build their Storybook in CI; it awaits the owner's approval
  before merge. Expo arrives with the first app (U01), which loads the fonts.
- Mobile reuses web hooks and tokens through relative imports, so there is one source of each.

## Open issues
- Saving the language against the account needs an Identity profile field (BACKLOG).
- Stacked on #15; merge #13, #14 and #15 first.

## Next task
- Review U00-3a; then U00-3b.
