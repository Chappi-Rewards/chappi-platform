# Handoff

## What changed
- U00-2a: packages/ui becomes a React package (`@chappi/ui`) with `I18nProvider`, `useT` and
  `useLanguage`; screens re-render on a language change without a reload.
- `Button`, `Field` and `StateView`, each with ready, loading, empty, error and offline states,
  44 px touch targets and labelled controls.
- Tokens now carry the design system's full font stacks, so text never falls back to serif.
- The string lint rule skips test files; component tests run with React server rendering.

## Decisions
- U00-2 exceeded the 15-file, 800-line limit (about 1,000 lines). Split into:
  - U00-2a React base: provider, Button, Field, StateView (this PR).
  - U00-2b data components: Card, Table, Pill, RoutePill, LanguagePicker.
  - U00-2c Storybook with every component in its five states and a language switch demo.
- Dependencies approved by the project owner for U00-2: react, react-dom and their types
  (this PR); storybook, @storybook/react-vite and vite (U00-2c, which records both in DECISIONS.md).
- Zobo cannot carry pill text: ink reaches 4.3 to 1 and white 4.05 to 1. It stays a border and
  dot colour only (applies in U00-2b).

## Open issues
- Saving the language against the account needs an Identity profile field (BACKLOG).
- U00-3 needs expo and react-native approved; U00-4 builds the mock API.

## Next task
- Review U00-2a; after merge open U00-2b.
