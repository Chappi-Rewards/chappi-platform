import { StyleSheet, Text, View } from 'react-native';
import type { MessageKey } from '../../i18n/src/index.mjs';
import { useT } from '../../ui/src/i18n.js';
import type { Status } from '../../ui/src/StateView.js';
import { Button } from './Button.js';
import { color, radius, space, textStyle } from './theme.js';

export type { Status };

const MESSAGE: Record<Exclude<Status, 'ready'>, MessageKey> = {
  loading: 'state.loading',
  empty: 'state.empty',
  error: 'state.error',
  offline: 'state.offline',
};

const DOT: Record<Exclude<Status, 'ready'>, string> = {
  loading: color.muted,
  empty: color.muted,
  error: color.zobo,
  offline: color['blue-deep'],
};

export interface StateViewProps {
  status: Exclude<Status, 'ready'>;
  message?: string;
  onRetry?: () => void;
}

export function StateView({ status, message, onRetry }: StateViewProps) {
  const t = useT();
  return (
    <View
      accessibilityRole={status === 'error' ? 'alert' : 'summary'}
      accessibilityState={{ busy: status === 'loading' }}
      aria-busy={status === 'loading'}
      accessibilityLiveRegion="polite"
      style={[styles.box, status === 'offline' ? styles.offline : null]}
    >
      <View style={[styles.dot, { backgroundColor: DOT[status] }]} />
      <Text style={styles.message}>{message ?? t(MESSAGE[status])}</Text>
      {onRetry && (status === 'error' || status === 'offline') ? (
        <View>
          <Button
            kind="secondary"
            label={t('action.retry')}
            onPress={onRetry}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    gap: space[3],
    padding: space[6],
    borderRadius: radius.md,
    backgroundColor: color.white,
  },
  offline: { backgroundColor: color['blue-tint'] },
  dot: { width: 10, height: 10, borderRadius: radius.pill },
  message: { ...textStyle('small'), color: color.ink, textAlign: 'center' },
});
