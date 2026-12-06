import { StyleSheet, Text, View } from 'react-native';
import { useT } from '../../ui/src/i18n.js';
import { color, fontStyle, radius, space, textStyle } from './theme.js';

export interface SyncBadgeProps {
  online: boolean;
  syncing: boolean;
  pending: number;
}

// Tells the shop owner, in one line, whether their offline sales have reached Chappi.
export function SyncBadge({ online, syncing, pending }: SyncBadgeProps) {
  const t = useT();
  const text = syncing
    ? t('state.syncing')
    : pending > 0
      ? t('state.queued', { count: pending })
      : online
        ? t('state.synced')
        : t('state.offline');
  const dot = syncing
    ? color.sky
    : pending > 0
      ? color.yellow
      : online
        ? color.ugu
        : color['blue-deep'];
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={[styles.badge, pending > 0 || !online ? styles.attention : null]}
    >
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space[2],
    paddingVertical: space[2],
    paddingHorizontal: space[3],
    borderRadius: radius.pill,
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
  },
  attention: { backgroundColor: color['blue-tint'] },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  text: {
    ...textStyle('small'),
    ...fontStyle('text', 700),
    color: color.ink,
    flexShrink: 1,
  },
});
