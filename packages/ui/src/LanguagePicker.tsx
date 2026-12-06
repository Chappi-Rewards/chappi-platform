import { useState } from 'react';
import { useLanguage, useT, useTranslator } from './i18n.js';
import type { Status } from './StateView.js';
import { color, font, radius, space, touchTargetMin, type } from './tokens.mjs';

// Lists every installed pack by its own name. No language is preselected by design:
// the current choice is shown, and changing it re-renders the app at once.
export function LanguagePicker() {
  const translator = useTranslator();
  const language = useLanguage();
  const t = useT();
  const [status, setStatus] = useState<Status>('ready');

  async function choose(code: string) {
    setStatus('loading');
    try {
      await translator.setLanguage(code);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }

  return (
    <fieldset
      style={{
        border: 'none',
        margin: 0,
        padding: 0,
        fontFamily: font.text,
        color: color.ink,
      }}
    >
      <legend
        style={{
          fontSize: type.title.size,
          fontWeight: 700,
          marginBottom: space[2],
        }}
      >
        {t('settings.language')}
      </legend>
      <p
        style={{
          margin: `0 0 ${space[4]}px`,
          color: color.muted,
          fontSize: type.small.size,
        }}
      >
        {t('settings.languageHint')}
      </p>
      <div
        role="radiogroup"
        aria-label={t('language.choose')}
        style={{ display: 'grid', gap: space[2] }}
      >
        {translator.languages().map(({ code, name }) => {
          const selected = code === language;
          return (
            <button
              key={code}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={status === 'loading'}
              onClick={() => void choose(code)}
              style={{
                minHeight: touchTargetMin,
                textAlign: 'left',
                padding: `${space[3]}px ${space[4]}px`,
                borderRadius: radius.md,
                border: `2px solid ${selected ? color.blue : color.line}`,
                background: selected ? color['blue-tint'] : color.white,
                color: color.ink,
                fontFamily: font.text,
                fontSize: type.body.size,
                fontWeight: selected ? 700 : 400,
                cursor: 'pointer',
              }}
            >
              {name}
            </button>
          );
        })}
      </div>
      {status === 'error' ? (
        <p role="alert" style={{ color: color.ink, fontSize: type.small.size }}>
          {t('state.error')}
        </p>
      ) : null}
    </fieldset>
  );
}
