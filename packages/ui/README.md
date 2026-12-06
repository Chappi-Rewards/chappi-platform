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

Data components (Card, Table, Pill, LanguagePicker) follow in U00-2b; Storybook in U00-2c.
