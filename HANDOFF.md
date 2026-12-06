# Handoff

## What changed
- U00-2b: `Card`, `Table`, `Pill`, `RoutePill` and `LanguagePicker` in packages/ui.
- Card and Table replace their content with the state view for loading, empty, error and
  offline; a table with no rows shows the empty state.
- Table rows open through a button in the first cell, so they work by keyboard and screen reader.
- LanguagePicker lists every installed pack by its own name and switches the app at once.

## Decisions
- U00-2 is split into U00-2a (React base, #13), U00-2b (this PR) and U00-2c (Storybook).
- Zobo is not a pill fill: ink reaches 4.3 to 1 and white 4.05 to 1, both under 4.5 to 1.
- Pills tilt and stickers show only on lively surfaces; calm surfaces stay straight.
- Table paging and CSV export belong to the ops console (U03), which owns the list queries.

## Open issues
- Saving the language against the account needs an Identity profile field (BACKLOG).
- U00-3 needs expo and react-native approved; U00-4 builds the mock API.

## Next task
- Review U00-2b after U00-2a merges; then open U00-2c.
