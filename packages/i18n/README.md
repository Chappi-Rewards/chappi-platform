# Language packs

Every word a user sees lives in a language pack in `packs/`, never in a component. The lint
rule `chappi/no-literal-ui-strings` fails the build on JSX text or a literal in a text prop
(`label`, `title`, `placeholder`, `alt`, `aria-label` and similar) in any `.tsx` file.

English (`en.json`) is the base pack and defines every key. No language is a default by design:
a user picks one in settings. Hausa (`ha.json`) is the first added pack; it carries every key
with empty values until a translator fills them, and an empty value shows English meanwhile.
Adding a language is a new JSON file with the same keys and `Translator.addPack`; no code
changes. A pack with a key English lacks is refused.

`Translator` (from `src/index.mts`):

- `t(key, values)`: fills `{name}` values; plural messages take `{ one, other }` and a `count`.
  Whole numbers in values are grouped (1,250).
- `setLanguage(code)`: switches at once and notifies `subscribe` listeners, so screens re-render
  without a reload, then saves the choice through a `LanguagePreferenceAdapter`.
- `restore()`: loads the saved choice, so the language follows the account across devices.
- `missingKeys(pack)`: the keys a pack has not translated yet.

Formatting, one helper for every surface, always in West Africa Time:

- `formatNaira(kobo)`: `₦1,250`, `₦1,250.50`, `-₦50`; integer kobo or bigint only.
- `formatCount(n)`: `18,240`. `formatBps(250)`: `2.5%`.
- `formatDate(value, locale, 'date' | 'time' | 'dateTime')`.
