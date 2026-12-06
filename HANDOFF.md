# Handoff

## What changed
- U00-3b: mobile `List` (virtualised, tuned for 2 GB Android), `SyncBadge` and `LanguagePicker`.
- `OfflineQueue` and `OfflineCache` on a storage adapter: offline sales keep their phone-made ID,
  send in order, survive a failed flush, and are never dropped; past the 7-day limit the app is
  told to stop selling offline.
- `planResize` and an `ImageCompressor` adapter for shrinking photos before upload.
- The theme gives phones per-weight font families and the web a font stack with a weight.

## Decisions
- U00-3 split into U00-3a (#16), U00-3b (this PR) and U00-3c (mobile Storybook).
- Image size and quality limits are not in params.ts or the spec, so the caller passes them;
  added to BACKLOG for the owner to set.

## Open issues
- react-native-web (#16) awaits the owner's approval.
- Image upload limits need values in packages/config/params.ts and docs/spec/params.md.
- Saving the language against the account needs an Identity profile field (BACKLOG).

## Next task
- Review U00-3b; then U00-3c, the mobile Storybook.
