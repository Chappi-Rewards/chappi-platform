import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { StateView, type Status } from './StateView.js';
import { color, radius, shadows, space, textStyle } from './theme.js';

export interface CardProps {
  title?: string;
  action?: ReactNode;
  status?: Status;
  onRetry?: () => void;
  tone?: 'white' | 'tint' | 'cream';
  children?: ReactNode;
}

const GROUND = {
  white: color.white,
  tint: color['blue-tint'],
  cream: color.cream,
};

export function Card({
  title,
  action,
  status = 'ready',
  onRetry,
  tone = 'white',
  children,
}: CardProps) {
  return (
    <View style={[styles.card, { backgroundColor: GROUND[tone] }]}>
      {title || action ? (
        <View style={styles.header}>
          {title ? (
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
          ) : null}
          {action}
        </View>
      ) : null}
      {status === 'ready' ? (
        children
      ) : (
        <StateView status={status} onRetry={onRetry} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.md, padding: space[6], boxShadow: shadows.card },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[3],
    marginBottom: space[4],
  },
  title: { ...textStyle('title'), color: color.ink, flexShrink: 1 },
});
