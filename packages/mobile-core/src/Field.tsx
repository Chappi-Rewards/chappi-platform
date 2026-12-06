import { useId } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from 'react-native';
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

export interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  optional?: boolean;
  status?: Status;
  keyboard?: KeyboardTypeOptions;
  placeholder?: string;
  secure?: boolean;
}

export function Field(props: FieldProps) {
  const {
    label,
    value,
    onChange,
    hint,
    optional,
    status = 'ready',
    keyboard = 'default',
  } = props;
  const t = useT();
  const id = useId();
  const error =
    props.error ?? (status === 'error' ? t('state.error') : undefined);
  const note = error ?? (status === 'offline' ? t('state.offline') : hint);
  const editable = status !== 'loading' && status !== 'offline';
  return (
    <View style={styles.wrap}>
      <Text nativeID={`${id}-label`} style={styles.label}>
        {label}
        {optional ? (
          <Text style={styles.optional}> {t('field.optional')}</Text>
        ) : null}
      </Text>
      <TextInput
        accessibilityLabelledBy={`${id}-label`}
        accessibilityLabel={label}
        accessibilityHint={note}
        accessibilityState={{ disabled: !editable, busy: status === 'loading' }}
        aria-busy={status === 'loading'}
        value={value}
        onChangeText={onChange}
        editable={editable}
        keyboardType={keyboard}
        secureTextEntry={props.secure}
        placeholder={status === 'empty' ? t('state.empty') : props.placeholder}
        placeholderTextColor={color.muted}
        style={[
          styles.input,
          error ? styles.invalid : null,
          editable ? null : styles.locked,
        ]}
      />
      {note ? (
        <Text
          accessibilityRole={error ? 'alert' : undefined}
          style={error ? styles.error : styles.hint}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  label: {
    ...textStyle('small'),
    ...fontStyle('text', 700),
    color: color.ink,
  },
  optional: { ...fontStyle('text', 400), color: color.muted },
  input: {
    ...textStyle('body'),
    minHeight: touchTargetMin,
    paddingHorizontal: space[4],
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: color.line,
    backgroundColor: color.white,
    color: color.ink,
  },
  invalid: { borderColor: color.zobo },
  locked: { backgroundColor: color['blue-tint'] },
  hint: { ...textStyle('small'), color: color.muted },
  error: { ...textStyle('small'), color: color.ink },
});
