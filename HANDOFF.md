# Handoff

## What changed
- U00-1: Chappi design tokens copied into packages/ui with contrast, tilt and touch-target helpers.
- Language packs in packages/i18n: English base pack, Hausa pack with every key and no text yet,
  a Translator that switches language live and saves the choice through an adapter.
- One formatter for naira from kobo (₦1,250), counts, basis points and West Africa Time dates.
- Lint rule `chappi/no-literal-ui-strings` fails any .tsx file that writes user-facing text.

## Decisions
- U00 cannot fit the 15-file, 800-line limit. Split proposed:
  - U00-1 tokens, language packs, formatter, string lint rule (this PR, no new dependencies).
  - U00-2 web components in packages/ui with Storybook; needs react, react-dom, storybook.
  - U00-3 mobile components in packages/mobile-core with Storybook; needs expo, react-native.
  - U00-4 OpenAPI contracts for the interface routes, typed fixtures and the mock server.
- New interface code uses .mts files so JSON packs import without a package manifest.
- No language is a default; English is the base pack that defines keys and fills gaps.

## Open issues
- Saving the language against the account needs an Identity profile field (BACKLOG).
- U00-2 and U00-3 need the dependencies above approved by the project owner.
- Hausa text comes from a translator; until then Hausa screens show English.
- The Claude GitHub app cannot push to this repository yet; an org admin must grant write access.

## Next task
- Review U00-1; after merge start U00-2.
