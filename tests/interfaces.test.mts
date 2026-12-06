import { describe, expect, it, vi } from 'vitest';
import {
  BASE_PACK,
  formatBps,
  formatCount,
  formatDate,
  formatNaira,
  missingKeys,
  Translator,
  unknownKeys,
  type LanguagePack,
  type LanguagePreferenceAdapter,
} from '../packages/i18n/src/index.mjs';
import ha from '../packages/i18n/packs/ha.json' with { type: 'json' };
import {
  color,
  contrast,
  meetsTextContrast,
  tiltFor,
  touchTargetMin,
} from '../packages/ui/src/tokens.mjs';

describe('design tokens', () => {
  it('match the design system pairs that carry text', () => {
    expect(meetsTextContrast('white', 'blue')).toBe(true);
    expect(meetsTextContrast('blue-deep', 'yellow')).toBe(true);
    expect(meetsTextContrast('ink', 'yellow')).toBe(true);
    expect(meetsTextContrast('muted', 'white')).toBe(true);
    expect(meetsTextContrast('muted', 'cream')).toBe(true);
    expect(meetsTextContrast('blue', 'yellow')).toBe(false);
    expect(contrast(color.white, color.blue)).toBeGreaterThan(5);
    expect(() => contrast('blue', color.white)).toThrow(RangeError);
  });

  it('keep calm surfaces straight and touch targets at 44 px', () => {
    expect(tiltFor('calm', 'lg')).toBe(0);
    expect(tiltFor('lively', 'sm')).toBe(-9);
    expect(touchTargetMin).toBe(44);
  });
});

describe('formatting', () => {
  it('shows naira from kobo the Chappi way', () => {
    expect(formatNaira(125000)).toBe('₦1,250');
    expect(formatNaira(125050)).toBe('₦1,250.50');
    expect(formatNaira(5)).toBe('₦0.05');
    expect(formatNaira(-5000)).toBe('-₦50');
    expect(formatNaira(0)).toBe('₦0');
    expect(formatNaira(3320075000n)).toBe('₦33,200,750');
    expect(() => formatNaira(12.5)).toThrow(RangeError);
  });

  it('groups counts and shows basis points as percentages', () => {
    expect(formatCount(18240)).toBe('18,240');
    expect(formatCount(-1200)).toBe('-1,200');
    expect(formatBps(250)).toBe('2.5%');
    expect(formatBps(100)).toBe('1%');
    expect(formatBps(5)).toBe('0.05%');
    expect(() => formatBps(2.5)).toThrow(RangeError);
  });

  it('shows dates in West Africa Time', () => {
    expect(formatDate('2026-12-05T23:30:00Z', 'en-NG')).toBe('6 Dec 2026');
    expect(
      formatDate(new Date('2026-12-05T09:05:00Z'), 'en-NG', 'time'),
    ).toMatch(/^10:05/);
    expect(formatDate('2026-12-05T23:30:00Z', 'xx-ZZ')).toBe('6 Dec 2026');
    expect(() => formatDate('not a date', 'en-NG')).toThrow(RangeError);
  });
});

describe('language packs', () => {
  it('Hausa carries every English key and nothing else', () => {
    const pack = ha as LanguagePack;
    expect(Object.keys(pack.strings).sort()).toEqual(
      Object.keys(BASE_PACK.strings).sort(),
    );
    expect(unknownKeys(pack)).toEqual([]);
    expect(missingKeys(pack)).toHaveLength(
      Object.keys(BASE_PACK.strings).length,
    );
    expect(missingKeys(BASE_PACK)).toEqual([]);
  });

  it('translates with values and plurals', () => {
    const i18n = new Translator();
    expect(i18n.language).toBe('en');
    expect(i18n.t('points.count', { count: 1 })).toBe('1 point');
    expect(i18n.t('points.count', { count: 1250 })).toBe('1,250 points');
    expect(i18n.t('money.due', { amount: formatNaira(125000) })).toBe(
      '₦1,250 due',
    );
    expect(i18n.t('settings.languageChanged')).toBe(
      'Language changed to {language}',
    );
    expect(() => i18n.t('points.count')).toThrow(RangeError);
  });

  it('switches every word without a reload and remembers the choice', async () => {
    let saved: string | null = null;
    const preference: LanguagePreferenceAdapter = {
      load: async () => saved,
      save: async (code) => {
        saved = code;
      },
    };
    const yoruba: LanguagePack = {
      meta: { code: 'yo', name: 'Yorùbá', locale: 'yo-NG' },
      strings: { 'action.back': 'Padà' },
    };
    const i18n = new Translator(undefined, preference);
    i18n.addPack(yoruba);
    const heard = vi.fn();
    const stop = i18n.subscribe(heard);
    await i18n.setLanguage('yo');
    expect(heard).toHaveBeenCalledWith('yo');
    expect(i18n.t('action.back')).toBe('Padà');
    expect(i18n.t('action.save')).toBe('Save');
    expect(i18n.locale).toBe('yo-NG');
    expect(saved).toBe('yo');
    stop();
    await i18n.setLanguage('en');
    expect(heard).toHaveBeenCalledTimes(1);

    const otherPhone = new Translator(undefined, preference);
    otherPhone.addPack(yoruba);
    await otherPhone.restore();
    expect(otherPhone.language).toBe('en');
    saved = 'ha';
    await otherPhone.restore();
    expect(otherPhone.language).toBe('ha');
    expect(otherPhone.t('action.save')).toBe('Save');
    expect(otherPhone.languages().map((l) => l.code)).toEqual([
      'en',
      'ha',
      'yo',
    ]);
    await expect(otherPhone.setLanguage('fr')).rejects.toThrow(RangeError);
  });

  it('refuses a pack with keys the base pack lacks', () => {
    const bad = {
      meta: { code: 'xx', name: 'X', locale: 'en-NG' },
      strings: { 'not.a.key': 'x' },
    };
    expect(() => new Translator([bad as unknown as LanguagePack])).toThrow(
      /not\.a\.key/,
    );
  });
});
