import type { MessageKey } from '../../i18n/src/index.mjs';
import { Button } from './Button.js';
import { useT } from './i18n.js';
import { color, radius, space, type } from './tokens.mjs';

// Every data surface is in one of these states.
export type Status = 'ready' | 'loading' | 'empty' | 'error' | 'offline';

const MESSAGE: Record<Exclude<Status, 'ready'>, MessageKey> = {
  loading: 'state.loading',
  empty: 'state.empty',
  error: 'state.error',
  offline: 'state.offline',
};

export interface StateViewProps {
  status: Exclude<Status, 'ready'>;
  message?: string;
  onRetry?: () => void;
}

export function StateView({ status, message, onRetry }: StateViewProps) {
  const t = useT();
  const tone =
    status === 'error'
      ? color.zobo
      : status === 'offline'
        ? color['blue-deep']
        : color.muted;
  return (
    <div
      role={status === 'error' ? 'alert' : 'status'}
      aria-busy={status === 'loading'}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: space[3],
        padding: space[6],
        borderRadius: radius.md,
        background: status === 'offline' ? color['blue-tint'] : color.white,
        textAlign: 'center',
      }}
    >
      <span
        aria-hidden
        style={{
          width: 10,
          height: 10,
          borderRadius: radius.pill,
          background: tone,
          display: 'block',
        }}
      />
      <p
        style={{
          margin: 0,
          color: color.ink,
          fontSize: type.small.size,
          lineHeight: `${type.small.lineHeight}px`,
        }}
      >
        {message ?? t(MESSAGE[status])}
      </p>
      {onRetry && (status === 'error' || status === 'offline') ? (
        <Button kind="secondary" label={t('action.retry')} onPress={onRetry} />
      ) : null}
    </div>
  );
}
