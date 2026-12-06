import type { Decorator, Preview } from '@storybook/react-vite';
import {
  BASE_PACK,
  Translator,
  type LanguagePack,
} from '../../i18n/src/index.mjs';
import { I18nProvider } from '../src/i18n.js';
import { font } from '../src/tokens.mjs';

// A pseudo-language made from English, so any word that does not change when it is
// selected is a word written outside a language pack.
function pseudo(text: string): string {
  return `[${text.replace(/\{\w+\}|[aeiou]/g, (part) => (part.length > 1 ? part : `${part}${part}`))}]`;
}
const strings = Object.fromEntries(
  Object.entries(BASE_PACK.strings).map(([key, message]) => [
    key,
    typeof message === 'string'
      ? pseudo(message)
      : { one: pseudo(message.one), other: pseudo(message.other) },
  ]),
) as LanguagePack['strings'];

const translator = new Translator();
translator.addPack({
  meta: { code: 'en-XA', name: 'Pseudo', locale: 'en-NG' },
  strings,
});

const withLanguage: Decorator = (Story, context) => {
  const code = String(context.globals.language ?? 'en');
  if (translator.language !== code) void translator.setLanguage(code);
  return (
    <I18nProvider translator={translator}>
      <div style={{ padding: 24, fontFamily: font.text }}>
        <Story />
      </div>
    </I18nProvider>
  );
};

const preview: Preview = {
  decorators: [withLanguage],
  globalTypes: {
    language: {
      description: 'Language pack',
      toolbar: {
        icon: 'globe',
        items: translator
          .languages()
          .map(({ code, name }) => ({ value: code, title: name })),
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { language: 'en' },
};

export default preview;
