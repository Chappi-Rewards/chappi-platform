import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  color,
  space,
  textStyle,
  touchTargetMin,
} from '../../../packages/mobile-core/src/index.js';

// The frame every screen sits in: a scrolling body and an optional footer pinned to the bottom.
export function Screen({
  title,
  children,
  footer,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        {title ? (
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
        ) : null}
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

export function Body({
  children,
  muted = false,
}: {
  children: ReactNode;
  muted?: boolean;
}) {
  return <Text style={[styles.text, muted && styles.muted]}>{children}</Text>;
}

// A plain text button for secondary moves, still a full touch target.
export function TextLink({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

// A tappable row in a list: a title, a line under it, and an optional note on the right.
export function Row({
  title,
  detail,
  note,
  onPress,
  label,
  selected,
}: {
  title: string;
  detail?: string;
  note?: string;
  onPress?: () => void;
  label?: string;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={selected === undefined ? 'button' : 'checkbox'}
      accessibilityState={
        selected === undefined ? undefined : { checked: selected }
      }
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={[styles.row, selected && styles.rowOn]}
    >
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {note ? <Text style={styles.rowNote}>{note}</Text> : null}
    </Pressable>
  );
}

// Choice chips in one line, one chosen at a time.
export function Segments<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.segments} accessibilityRole="tablist">
      {options.map((o) => (
        <Pressable
          key={o.value}
          accessibilityRole="tab"
          accessibilityState={{ selected: o.value === value }}
          onPress={() => onChange(o.value)}
          style={[styles.segment, o.value === value && styles.segmentOn]}
        >
          <Text style={styles.segmentText}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    minHeight: touchTargetMin,
    paddingVertical: space[2],
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  rowOn: { backgroundColor: color['blue-tint'] },
  rowText: { flex: 1 },
  rowTitle: { ...textStyle('body-strong'), color: color.ink },
  rowDetail: { ...textStyle('small'), color: color.muted },
  rowNote: { ...textStyle('body-strong'), color: color['blue-deep'] },
  segments: { flexDirection: 'row', gap: space[2] },
  segment: {
    flex: 1,
    minHeight: touchTargetMin,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { borderColor: color.blue, backgroundColor: color['blue-tint'] },
  segmentText: { ...textStyle('small'), color: color['blue-deep'] },
  screen: { flex: 1, backgroundColor: color.white },
  body: { padding: space[4], gap: space[4] },
  title: { ...textStyle('headline'), color: color.ink },
  text: { ...textStyle('body'), color: color.ink },
  muted: { color: color.muted },
  footer: {
    padding: space[4],
    gap: space[3],
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  link: { minHeight: touchTargetMin, justifyContent: 'center' },
  linkText: { ...textStyle('body-strong'), color: color.blue },
});
