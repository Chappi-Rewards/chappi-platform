import { useId } from 'react';
import { useT } from './i18n.js';
import type { Status } from './StateView.js';
import { color, font, radius, space, touchTargetMin, type } from './tokens.mjs';

export interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  status?: Status;
  inputMode?: 'text' | 'numeric' | 'tel' | 'search' | 'email';
  placeholder?: string;
}

export function Field(props: FieldProps) {
  const {
    label,
    value,
    onChange,
    hint,
    optional,
    status = 'ready',
    inputMode = 'text',
    placeholder,
  } = props;
  const t = useT();
  const id = useId();
  const error =
    props.error ?? (status === 'error' ? t('state.error') : undefined);
  const note = error ?? (status === 'offline' ? t('state.offline') : hint);
  const disabled = status === 'loading' || status === 'offline';
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: space[2],
        fontFamily: font.text,
      }}
    >
      <label
        htmlFor={id}
        style={{ color: color.ink, fontSize: type.small.size, fontWeight: 700 }}
      >
        {label}
        {optional ? (
          <span style={{ color: color.muted, fontWeight: 400 }}>
            {' '}
            {t('field.optional')}
          </span>
        ) : null}
      </label>
      <input
        id={id}
        value={value}
        inputMode={inputMode}
        placeholder={status === 'empty' ? t('state.empty') : placeholder}
        disabled={disabled}
        aria-busy={status === 'loading'}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(event) => onChange(event.target.value)}
        style={{
          minHeight: touchTargetMin,
          padding: `0 ${space[4]}px`,
          borderRadius: radius.sm,
          border: `2px solid ${error ? color.zobo : color.line}`,
          background: disabled ? color['blue-tint'] : color.white,
          color: color.ink,
          fontFamily: font.text,
          fontSize: type.body.size,
        }}
      />
      {note ? (
        <span
          id={`${id}-note`}
          role={error ? 'alert' : undefined}
          style={{
            color: error ? color.ink : color.muted,
            fontSize: type.small.size,
          }}
        >
          {note}
        </span>
      ) : null}
    </div>
  );
}
