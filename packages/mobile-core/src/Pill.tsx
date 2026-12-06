import { StyleSheet, Text, View } from 'react-native';
import type { PillTone } from '../../ui/src/Pill.js';
import type { Surface } from '../../ui/src/tokens.mjs';
import { color, radius, shadows, space, textStyle, tiltFor } from './theme.js';

export type { PillTone };

// Text colour on each fill, from the design system's contrast rules. Zobo carries no text.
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

// Calm surfaces (money, receipts, support) keep pills straight and show no stickers.
export function Pill({
  label,
  tone = 'blue',
  surface = 'calm',
  tilt = 'sm',
  sticker = false,
}: PillProps) {
  const isSticker = sticker && surface === 'lively';
  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: color[tone],
          transform: [{ rotate: `${tiltFor(surface, tilt)}deg` }],
        },
        tone === 'white' ? styles.outlined : null,
        isSticker ? styles.sticker : null,
      ]}
    >
      <Text style={[styles.label, { color: TEXT[tone] }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    paddingVertical: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.pill,
  },
  outlined: { borderWidth: 2, borderColor: color.line },
  sticker: {
    borderWidth: 6,
    borderColor: color.white,
    boxShadow: shadows.sticker,
  },
  label: textStyle('pill-label'),
});
