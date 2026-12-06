import { Fragment } from 'react';
import {
  color,
  font,
  radius,
  shadow,
  space,
  stroke,
  tiltFor,
  type,
  type Surface,
} from './tokens.mjs';

// Zobo is left out: neither ink (4.3:1) nor white (4.05:1) reaches 4.5:1 on it at pill size.
export type PillTone = 'blue' | 'yellow' | 'white' | 'ugu' | 'sky' | 'jollof';

// Text colour on each fill, from the design system's contrast rules.
const TEXT: Record<PillTone, string> = {
  blue: color.white,
  yellow: color['blue-deep'],
  white: color.ink,
  ugu: color.ink,
  sky: color.ink,
  jollof: color.ink,
};

export interface PillProps {
  label: string;
  tone?: PillTone;
  surface?: Surface;
  tilt?: 'xs' | 'sm' | 'md' | 'lg';
  sticker?: boolean;
}

// Pills and stickers are static labels; on calm surfaces they never tilt and stickers are refused.
export function Pill({
  label,
  tone = 'blue',
  surface = 'calm',
  tilt = 'sm',
  sticker = false,
}: PillProps) {
  const isSticker = sticker && surface === 'lively';
  const lift = shadow.sticker;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: `${space[2]}px ${space[4]}px`,
        borderRadius: radius.pill,
        background: color[tone],
        color: TEXT[tone],
        border: isSticker
          ? `${stroke.sticker}px solid ${color.white}`
          : tone === 'white'
            ? `2px solid ${color.line}`
            : 'none',
        boxShadow: isSticker
          ? `${lift.x}px ${lift.y}px ${lift.blur}px rgba(11, 22, 64, ${lift.opacity})`
          : undefined,
        transform: `rotate(${tiltFor(surface, tilt)}deg)`,
        fontFamily: font.text,
        fontSize: type['pill-label'].size,
        fontWeight: type['pill-label'].weight,
        lineHeight: 1,
      }}
    >
      {label}
    </span>
  );
}

export function RoutePill({ steps }: { steps: string[] }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: space[2],
        padding: `${space[2]}px ${space[4]}px`,
        borderRadius: radius.pill,
        background: color['blue-tint'],
        color: color['blue-deep'],
        fontFamily: font.text,
        fontSize: type.caption.size,
        fontWeight: type.caption.weight,
        letterSpacing: `${type.caption.letterSpacing}em`,
        textTransform: 'uppercase',
      }}
    >
      {steps.map((step, index) => (
        <Fragment key={`${index}-${step}`}>
          {index > 0 ? <span aria-hidden>{'→'}</span> : null}
          <span>{step}</span>
        </Fragment>
      ))}
    </span>
  );
}
