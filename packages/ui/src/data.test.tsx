import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { Translator, type LanguagePack } from '../../i18n/src/index.mjs';
import { Card } from './Card.js';
import { I18nProvider, useT } from './i18n.js';
import { LanguagePicker } from './LanguagePicker.js';
import { Pill, RoutePill } from './Pill.js';
import type { Status } from './StateView.js';
import { Table } from './Table.js';
import { meetsTextContrast } from './tokens.mjs';

const STATES: Status[] = ['ready', 'loading', 'empty', 'error', 'offline'];
const noop = () => undefined;

function render(element: ReactElement, translator = new Translator()): string {
  return renderToStaticMarkup(
    <I18nProvider translator={translator}>{element}</I18nProvider>,
  );
}

function table(rows: { id: string }[], status: Status = 'ready') {
  return render(
    <Table
      rows={rows}
      status={status}
      rowKey={(r) => r.id}
      onRowPress={noop}
      onRetry={noop}
      columns={[
        { key: 'id', header: 'h-id', render: (r) => r.id },
        { key: 'n', header: 'h-n', align: 'end', render: () => 'n' },
      ]}
    />,
  );
}

describe('data components', () => {
  it('Card swaps its content for a state view', () => {
    for (const status of STATES.filter((s) => s !== 'ready')) {
      expect(render(<Card status={status}>content-key</Card>)).not.toContain(
        'content-key',
      );
    }
    const ready = render(
      <Card title="title-key" tone="cream">
        content-key
      </Card>,
    );
    expect(ready).toContain('content-key');
    expect(ready).toContain('<h2');
  });

  it('Table shows rows, an empty state and each other state', () => {
    const rows = table([{ id: 'row-a' }, { id: 'row-b' }]);
    expect(rows).toContain('2 rows');
    expect(rows).toContain('scope="col"');
    expect(rows.match(/<button/g)).toHaveLength(2);
    expect(rows).toContain('text-align:right');
    expect(table([])).toContain('Nothing here yet');
    expect(table([{ id: 'row-a' }], 'loading')).toContain('aria-busy="true"');
    expect(table([{ id: 'row-a' }], 'error')).toContain('role="alert"');
    expect(table([{ id: 'row-a' }], 'offline')).toContain('You are offline');
  });

  it('keeps calm surfaces straight and refuses stickers there', () => {
    const calm = render(<Pill label="p" sticker tilt="lg" />);
    expect(calm).toContain('rotate(0deg)');
    expect(calm).not.toContain('box-shadow');
    const lively = render(
      <Pill label="p" sticker tilt="lg" surface="lively" />,
    );
    expect(lively).toContain('rotate(-22deg)');
    expect(lively).toContain('box-shadow');
    expect(
      render(<RoutePill steps={['a', 'b', 'c']} />).match(/→/g),
    ).toHaveLength(2);
  });

  it('uses only pill fills that carry text at 4.5 to 1', () => {
    for (const fill of ['ugu', 'sky', 'jollof'] as const)
      expect(meetsTextContrast('ink', fill)).toBe(true);
    expect(meetsTextContrast('ink', 'zobo')).toBe(false);
    expect(meetsTextContrast('white', 'zobo')).toBe(false);
  });
});

describe('language picker', () => {
  function Screen() {
    const t = useT();
    return (
      <Card title={t('action.continue')}>
        <LanguagePicker />
      </Card>
    );
  }

  it('lists every pack by name and changes every word when one is chosen', async () => {
    const test: LanguagePack = {
      meta: { code: 'tt', name: 'Test', locale: 'en-NG' },
      strings: {
        'action.continue': 'tt-continue',
        'settings.language': 'tt-language',
        'settings.languageHint': 'tt-hint',
        'language.choose': 'tt-choose',
      },
    };
    const translator = new Translator();
    translator.addPack(test);
    const before = render(<Screen />, translator);
    for (const name of ['English', 'Hausa', 'Test'])
      expect(before).toContain(`>${name}<`);
    expect(before).toMatch(/aria-checked="true"[^>]*>English</);
    await translator.setLanguage('tt');
    const after = render(<Screen />, translator);
    for (const word of Object.values(test.strings))
      expect(after).toContain(String(word));
    for (const word of ['Continue', 'Language', 'Choose a language'])
      expect(after).not.toContain(`>${word}<`);
    expect(after).toMatch(/aria-checked="true"[^>]*>Test</);
  });
});
