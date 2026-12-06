import type { ReactNode } from 'react';
import { StateView, type Status } from './StateView.js';
import { color, font, radius, shadow, space, type } from './tokens.mjs';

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
  const lift = shadow.card;
  return (
    <section
      style={{
        background: GROUND[tone],
        borderRadius: radius.md,
        padding: space[6],
        boxShadow: `${lift.x}px ${lift.y}px ${lift.blur}px rgba(11, 22, 64, ${lift.opacity})`,
        fontFamily: font.text,
        color: color.ink,
      }}
    >
      {title || action ? (
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: space[3],
            marginBottom: space[4],
          }}
        >
          {title ? (
            <h2
              style={{
                margin: 0,
                fontSize: type.title.size,
                lineHeight: `${type.title.lineHeight}px`,
              }}
            >
              {title}
            </h2>
          ) : null}
          {action}
        </header>
      ) : null}
      {status === 'ready' ? (
        children
      ) : (
        <StateView status={status} onRetry={onRetry} />
      )}
    </section>
  );
}
