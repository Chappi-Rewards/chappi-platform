import { useT } from './i18n.js';
import type { Status } from './StateView.js';
import { color, font, radius, space, touchTargetMin, type } from './tokens.mjs';

export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger';

const KIND: Record<
  ButtonKind,
  { background: string; text: string; border: string }
> = {
  primary: {
    background: color.yellow,
    text: color['blue-deep'],
    border: color.yellow,
  },
  secondary: { background: color.blue, text: color.white, border: color.blue },
  quiet: { background: color.white, text: color.ink, border: color.line },
  danger: { background: color.white, text: color.ink, border: color.zobo },
};

export interface ButtonProps {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  status?: Status;
  fullWidth?: boolean;
}

// loading: busy and not pressable. offline: queued actions only, so the button is disabled.
// error: the label becomes "Try again". empty: nothing to act on, so it is disabled.
export function Button({
  label,
  onPress,
  kind = 'primary',
  status = 'ready',
  fullWidth = false,
}: ButtonProps) {
  const t = useT();
  const style = KIND[kind];
  const disabled =
    status === 'loading' || status === 'offline' || status === 'empty';
  const text =
    status === 'loading'
      ? t('state.loading')
      : status === 'error'
        ? t('action.retry')
        : label;
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onPress}
      disabled={disabled}
      aria-busy={status === 'loading'}
      aria-label={
        status === 'offline' ? `${label}. ${t('state.offline')}` : undefined
      }
      style={{
        minHeight: touchTargetMin,
        minWidth: touchTargetMin,
        width: fullWidth ? '100%' : undefined,
        padding: `${space[3]}px ${space[6]}px`,
        borderRadius: radius.md,
        border: `2px solid ${style.border}`,
        background: style.background,
        color: style.text,
        fontFamily: font.text,
        fontSize: type['body-strong'].size,
        fontWeight: 900,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {text}
    </button>
  );
}
