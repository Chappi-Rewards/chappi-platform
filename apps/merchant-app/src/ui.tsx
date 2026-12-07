import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { color, space, textStyle, touchTargetMin } from '../../../packages/mobile-core/src/index.js';

// The frame every screen sits in: a scrolling body and an optional footer pinned to the bottom.
export function Screen({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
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

export function Body({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return <Text style={[styles.text, muted && styles.muted]}>{children}</Text>;
}

// A plain text button for secondary moves, still a full touch target.
export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.white },
  body: { padding: space[4], gap: space[4] },
  title: { ...textStyle('headline'), color: color.ink },
  text: { ...textStyle('body'), color: color.ink },
  muted: { color: color.muted },
  footer: { padding: space[4], gap: space[3], borderTopWidth: 1, borderTopColor: color.line },
  link: { minHeight: touchTargetMin, justifyContent: 'center' },
  linkText: { ...textStyle('body-strong'), color: color.blue },
});
