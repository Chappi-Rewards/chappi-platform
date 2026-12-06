# UI

The Chappi design system for web. Import from `src/index.ts`.

`tokens.json` is copied from the Chappi design system: colours, font stacks, type styles,
spacing, radii, shadows, tilt and strokes. Change the design system, then copy the file again;
never edit a value here by hand. `src/tokens.mts` exposes the tokens with:

- `tiltFor(surface, name)`: calm surfaces (money, receipts, support) are never tilted.
- `contrast(a, b)` and `meetsTextContrast(fg, bg)`: WCAG contrast, minimum 4.5 to 1 for text.
- `touchTargetMin`: 44 px for every control.

## Language

Wrap each app in `I18nProvider` with a `Translator` from `packages/i18n`. `useT()` returns the
translate function and `useLanguage()` the current code; both re-render the moment the language
changes, so no screen reloads. Components take already translated text as props.

## States

Every component takes `status`: `ready`, `loading`, `empty`, `error` or `offline`.

- `Button`: loading is busy and not pressable; offline and empty are disabled, and offline says
  why to screen readers; error turns the label into "Try again". Kinds: primary (yellow),
  secondary (blue), quiet, danger.
- `Field`: labelled input with hint, error and optional marker; loading and offline disable it.
- `StateView`: the message for a non-ready state, with a retry for error and offline.

- `Card`: titled container on white, blue tint or cream; any non-ready state replaces its content.
- `Table`: columns with a header and a render function; no rows shows the empty state. With
  `onRowPress`, the first cell of each row is a button, so rows work by keyboard and screen reader.

## Labels and settings

- `Pill`: tones blue, yellow, white, ugu, sky and jollof, each with its contrast-safe text colour.
  Zobo is not a pill fill: neither ink (4.3 to 1) nor white (4.05 to 1) reaches 4.5 to 1 on it.
  Tilt and stickers apply only on lively surfaces; on calm surfaces pills stay straight.
- `RoutePill`: steps joined by arrows, as in Shop, Earn, Enjoy.
- `LanguagePicker`: every installed pack by its own name, the current one marked; choosing one
  switches the app at once and saves the choice through the translator.

## Storybook

`pnpm storybook:build` from the root builds it, and CI runs the same command on every pull
request. `pnpm --filter @chappi/ui storybook` runs it locally on port 6006. Each component has a
story showing it in all five states side by side. The toolbar's globe switches language pack;
the Pseudo pack is built from English with doubled vowels in brackets, so any word that does not
change when Pseudo is chosen was written outside a language pack. The Language switch story is
the demo screen for live switching.
