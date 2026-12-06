import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { Translator, type LanguagePack } from '../../i18n/src/index.mjs';
import { Button } from './Button.js';
import { Field } from './Field.js';
import { I18nProvider, useT } from './i18n.js';
import { StateView, type Status } from './StateView.js';
import { meetsTextContrast } from './tokens.mjs';

const STATES: Status[] = ['ready', 'loading', 'empty', 'error', 'offline'];
const noop = () => undefined;

function render(element: ReactElement, translator = new Translator()): string {
  return renderToStaticMarkup(
    <I18nProvider translator={translator}>{element}</I18nProvider>,
  );
}

describe('base component states', () => {
  it('Button shows each state', () => {
    const html = Object.fromEntries(
      STATES.map((s) => [
        s,
        render(<Button label="label-key" onPress={noop} status={s} />),
      ]),
    );
    expect(html.ready).toContain('label-key');
    expect(html.ready).toContain('min-height:44px');
    expect(html.loading).toContain('aria-busy="true"');
    expect(html.loading).toContain('Loading');
    expect(html.error).toContain('Try again');
    expect(html.offline).toContain('disabled');
    expect(html.offline).toContain('You are offline');
    expect(html.empty).toContain('disabled');
  });

  it('Field shows each state and links its label', () => {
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
    expect(html('ready')).toMatch(/<label for="([^"]+)".*id="\1"/);
    expect(html('loading')).toContain('aria-busy="true"');
    expect(html('empty')).toContain('placeholder="Nothing here yet"');
    expect(html('error')).toContain('aria-invalid="true"');
    expect(html('offline')).toContain('You are offline');
  });

  it('StateView offers a retry only where retrying helps', () => {
    expect(render(<StateView status="error" onRetry={noop} />)).toContain(
      'role="alert"',
    );
    expect(render(<StateView status="offline" onRetry={noop} />)).toContain(
      'Try again',
    );
    expect(render(<StateView status="loading" onRetry={noop} />)).not.toContain(
      'Try again',
    );
    expect(render(<StateView status="empty" message="custom-key" />)).toContain(
      'custom-key',
    );
  });

  it('uses only button text and fill pairs that meet contrast', () => {
    expect(meetsTextContrast('blue-deep', 'yellow')).toBe(true);
    expect(meetsTextContrast('white', 'blue')).toBe(true);
    expect(meetsTextContrast('ink', 'white')).toBe(true);
  });
});

describe('language switching', () => {
  function Screen() {
    const t = useT();
    return (
      <Button label={t('action.confirm')} onPress={noop} status="offline" />
    );
  }

  it('changes every word on a screen when the language changes', async () => {
    const test: LanguagePack = {
      meta: { code: 'tt', name: 'Test', locale: 'en-NG' },
      strings: {
        'action.confirm': 'tt-confirm',
        'state.offline': 'tt-offline',
      },
    };
    const translator = new Translator();
    translator.addPack(test);
    expect(render(<Screen />, translator)).toContain('Confirm');
    await translator.setLanguage('tt');
    const after = render(<Screen />, translator);
    expect(after).toContain('tt-confirm. tt-offline');
    expect(after).not.toContain('Confirm');
  });

  it('requires the provider', () => {
    expect(() =>
      renderToStaticMarkup(<Button label="x" onPress={noop} />),
    ).toThrow(/I18nProvider/);
  });
});
