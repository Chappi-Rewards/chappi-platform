import { Pressable, StyleSheet, Text } from 'react-native';
import { useT } from '../../ui/src/i18n.js';
import type { Status } from '../../ui/src/StateView.js';
import {
  color,
  fontStyle,
  radius,
  space,
  textStyle,
  touchTargetMin,
} from './theme.js';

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

// Same states as the web Button: loading is busy, offline and empty are disabled,
// error turns the label into "Try again".
export function Button({
  label,
  onPress,
  kind = 'primary',
  status = 'ready',
  fullWidth = false,
}: ButtonProps) {
  const t = useT();
  const look = KIND[kind];
  const disabled =
    status === 'loading' || status === 'offline' || status === 'empty';
  const text =
    status === 'loading'
      ? t('state.loading')
      : status === 'error'
        ? t('action.retry')
        : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        status === 'offline' ? `${label}. ${t('state.offline')}` : text
      }
      accessibilityState={{ disabled, busy: status === 'loading' }}
      aria-busy={status === 'loading'}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: look.background, borderColor: look.border },
        fullWidth ? styles.full : null,
        disabled ? styles.disabled : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <Text style={[styles.label, { color: look.text }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: touchTargetMin,
    minWidth: touchTargetMin,
    paddingVertical: space[3],
    paddingHorizontal: space[6],
    borderRadius: radius.md,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  full: { alignSelf: 'stretch' },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.8 },
  label: { ...textStyle('body-strong'), ...fontStyle('text', 900) },
});
