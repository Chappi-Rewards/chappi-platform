import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { Translator, type LanguagePack } from '../../i18n/src/index.mjs';
import {
  Button,
  Card,
  Field,
  I18nProvider,
  nativeFamily,
  Pill,
  StateView,
  textStyle,
  useT,
  type Status,
} from './index.js';

// React Native components render through react-native-web here, the same path Storybook uses.
const STATES: Status[] = ['ready', 'loading', 'empty', 'error', 'offline'];
const noop = () => undefined;

// react-native-web turns StyleSheet styles into atomic CSS classes; this reads the rule a
// rendered class carries.
function declares(html: string, declaration: string): boolean {
  const css = String(
    (
      StyleSheet as unknown as { getSheet(): { textContent: string } }
    ).getSheet().textContent,
  );
  const classes = new Set(
    [...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(' ')),
  );
  return [...css.matchAll(/\.([\w-]+)\{([^}]*)\}/g)].some(
    ([, name, body]) => classes.has(name) && body.includes(declaration),
  );
}

function render(element: ReactElement, translator = new Translator()): string {
  return renderToStaticMarkup(
    <I18nProvider translator={translator}>{element}</I18nProvider>,
  );
}

describe('theme', () => {
  it('maps every weight to the font family the app loads', () => {
    expect(nativeFamily('text', 400)).toBe('Lato_400Regular');
    expect(nativeFamily('text', 700)).toBe('Lato_700Bold');
    expect(nativeFamily('text', 900)).toBe('Lato_900Black');
    expect(nativeFamily('display', 700)).toBe('Poppins_700Bold');
    expect(nativeFamily('display', 800)).toBe('Poppins_800ExtraBold');
  });

  it('gives the web a font stack and weight, since per-weight families exist only on phones', () => {
    expect(textStyle('title')).toMatchObject({
      fontWeight: '700',
      fontSize: 20,
      lineHeight: 26,
    });
    expect(textStyle('title').fontFamily).toMatch(/^Lato,/);
    expect(textStyle('display-m').fontFamily).toMatch(/^Poppins,/);
    expect(textStyle('caption').letterSpacing).toBeCloseTo(0.96);
  });
});

describe('mobile component states', () => {
  it('Button shows each state with a 44 point target', () => {
    const html = Object.fromEntries(
      STATES.map((s) => [
        s,
        render(<Button label="label-key" onPress={noop} status={s} />),
      ]),
    );
    expect(html.ready).toContain('label-key');
    expect(html.ready).toContain('role="button"');
    expect(declares(html.ready, 'min-height:44px')).toBe(true);
    expect(declares(html.ready, 'min-width:44px')).toBe(true);
    expect(html.loading).toContain('aria-busy="true"');
    expect(html.loading).toContain('Loading');
    expect(html.error).toContain('Try again');
    expect(html.offline).toContain('aria-disabled="true"');
    expect(html.offline).toContain('You are offline');
    expect(html.empty).toContain('aria-disabled="true"');
  });

  it('Field shows each state', () => {
    const html = (s: Status) =>
      render(
        <Field
          label="field-key"
          value=""
          onChange={noop}
          status={s}
          optional
        />,
      );
    expect(html('ready')).toContain('Optional');
    expect(html('ready')).toContain('aria-label="field-key"');
    expect(html('loading')).toContain('readOnly=""');
    expect(declares(html('ready'), 'min-height:44px')).toBe(true);
    expect(html('empty')).toContain('placeholder="Nothing here yet"');
    expect(html('error')).toContain('role="alert"');
    expect(html('offline')).toContain('You are offline');
  });

  it('Card swaps content for a state view, which offers retry only where it helps', () => {
    for (const s of STATES.filter((x) => x !== 'ready')) {
      expect(render(<Card status={s}>{'content-key'}</Card>)).not.toContain(
        'content-key',
      );
    }
    expect(render(<Card title="title-key">{'content-key'}</Card>)).toContain(
      'content-key',
    );
    expect(render(<StateView status="offline" onRetry={noop} />)).toContain(
      'Try again',
    );
    expect(render(<StateView status="loading" onRetry={noop} />)).not.toContain(
      'Try again',
    );
  });

  it('keeps calm surfaces straight and refuses stickers there', () => {
    const calm = render(<Pill label="p" sticker tilt="lg" />);
    expect(calm).toContain('rotate(0deg)');
    expect(declares(calm, 'box-shadow')).toBe(false);
    const lively = render(
      <Pill label="p" sticker tilt="lg" surface="lively" />,
    );
    expect(lively).toContain('rotate(-22deg)');
    expect(declares(lively, 'box-shadow')).toBe(true);
  });
});

describe('language switching on mobile', () => {
  function Screen() {
    const t = useT();
    return (
      <Card title={t('action.continue')}>
        <Button label={t('action.confirm')} onPress={noop} />
      </Card>
    );
  }

  it('changes every word when the language changes', async () => {
    const test: LanguagePack = {
      meta: { code: 'tt', name: 'Test', locale: 'en-NG' },
      strings: {
        'action.continue': 'tt-continue',
        'action.confirm': 'tt-confirm',
      },
    };
    const translator = new Translator();
    translator.addPack(test);
    expect(render(<Screen />, translator)).toContain('Continue');
    await translator.setLanguage('tt');
    const after = render(<Screen />, translator);
    expect(after).toContain('tt-continue');
    expect(after).toContain('tt-confirm');
    expect(after).not.toContain('Continue');
  });
});
