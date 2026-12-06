# Mobile core

Shared React Native code for the merchant, field agent and shopper apps. Import from
`src/index.ts`. T02A brings in the current app's API client, sign-in and Lottie moments.

## Theme

`src/theme.ts` reads the Chappi tokens from `packages/ui`, so web and mobile share one source.
On Android each weight of a custom font is its own family, so `textStyle(name)` returns the
family for that weight: `Lato_400Regular`, `Lato_700Bold`, `Lato_900Black`, `Poppins_700Bold`
and `Poppins_800ExtraBold`. Apps must load exactly these with expo-font (U01). Shadows use the
`boxShadow` style, which React Native supports on the new architecture.

## Language

`I18nProvider`, `useT` and `useLanguage` are the same hooks as the web; screens re-render on a
language change without a restart. Components take already translated text as props.

## Components

Each takes `status`: `ready`, `loading`, `empty`, `error` or `offline`, with the same meaning
as on the web.

- `Button`: 44 point target plus an 8 point hit slop; loading is busy; offline and empty are
  disabled and offline says why to screen readers; error turns the label into "Try again".
- `Field`: labelled text input; loading and offline make it read-only.
- `Card`: any non-ready state replaces its content with `StateView`.
- `StateView`: the message for a non-ready state, with a retry for error and offline.
- `Pill`: same tones as the web; tilt and stickers only on lively surfaces.

## Tests

Components are tested through react-native-web with server rendering; the root Vitest config
aliases `react-native` to it. react-native-web styles become CSS classes, so tests read the
generated stylesheet to check sizes and shadows.
