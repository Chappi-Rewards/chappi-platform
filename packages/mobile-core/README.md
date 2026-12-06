# Mobile core

Shared React Native code for the merchant, field agent and shopper apps. Import from
`src/index.ts`. T02A brings in the current app's API client, sign-in and Lottie moments.

## Theme

`src/theme.ts` reads the Chappi tokens from `packages/ui`, so web and mobile share one source.
On Android each weight of a custom font is its own family, so `textStyle(name)` returns the
family for that weight: `Lato_400Regular`, `Lato_700Bold`, `Lato_900Black`, `Poppins_700Bold`
and `Poppins_800ExtraBold`. Apps must load exactly these with expo-font (U01). On the web
(Storybook) `fontStyle` gives the font stack and a weight instead. Shadows use the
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
- `List`: a virtualised list tuned for a 2 GB Android phone (`LIST_TUNING`); pass `itemHeight`
  when rows have a fixed height so it can skip measuring. No rows shows the empty state.
- `SyncBadge`: one line saying whether offline actions have reached Chappi.
- `LanguagePicker`: every installed pack by name; choosing one re-renders the app at once.

## Offline

- `OfflineQueue`: offline actions such as sales wait in order. Each gets its ID on the phone, so
  the server records an action sent twice only once. `flush(send)` sends in order and stops at
  the first failure; writes are serialised so nothing saved during a flush is lost. Nothing is
  dropped: `overLimit()` turns true once the oldest item passes `OFFLINE_UNSYNCED_SALES_MAX_DAYS`,
  and the app must then stop offline selling and ask the user to connect.
- `OfflineCache`: the last copy of server data, with the time it was saved.
- Both sit on a `KeyValueStore`; apps back it with expo-sqlite (U01), tests use `MemoryStore`.

## Photos

`planResize` fits a photo's longest edge within a limit without enlarging it, and
`compressPhoto` passes that plan to an `ImageCompressor` adapter (expo-image-manipulator in U01).
The limits are passed in until they are added to `packages/config/params.ts`.

## Storybook

`pnpm storybook:build` from the root builds the web and mobile Storybooks; CI runs it on every
pull request. Mobile components render through react-native-web in a 390 point phone frame,
with the same language toolbar and Pseudo pack as the web.

## Tests

Components are tested through react-native-web with server rendering; the root Vitest config
aliases `react-native` to it. react-native-web styles become CSS classes, so tests read the
generated stylesheet to check sizes and shadows.
