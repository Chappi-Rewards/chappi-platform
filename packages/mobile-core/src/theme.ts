import { Platform, type TextStyle } from 'react-native';
import {
  color,
  font as stacks,
  radius,
  shadow,
  space,
  tiltFor,
  touchTargetMin,
  type,
  type TypeStyleName,
} from '../../ui/src/tokens.mjs';

export { color, radius, space, tiltFor, touchTargetMin };

// On Android each weight of a custom font is its own family. These are the names the apps
// load with expo-font (U01), so a weight never falls back to the system font.
export const fontFamily = {
  text: { 400: 'Lato_400Regular', 700: 'Lato_700Bold', 900: 'Lato_900Black' },
  display: { 700: 'Poppins_700Bold', 800: 'Poppins_800ExtraBold' },
} as const;

export type FontKind = 'text' | 'display';
export type FontWeight = 400 | 700 | 800 | 900;

// The family name a native app loads for this kind and weight.
export function nativeFamily(kind: FontKind, weight: FontWeight): string {
  if (kind === 'display')
    return weight >= 800 ? fontFamily.display[800] : fontFamily.display[700];
  if (weight >= 900) return fontFamily.text[900];
  return weight >= 700 ? fontFamily.text[700] : fontFamily.text[400];
}

// Native apps get the per-weight family; the web (Storybook) gets the stack and a weight.
export function fontStyle(kind: FontKind, weight: FontWeight): TextStyle {
  if (Platform.OS === 'web')
    return {
      fontFamily: stacks[kind],
      fontWeight: String(weight) as TextStyle['fontWeight'],
    };
  return { fontFamily: nativeFamily(kind, weight) };
}

// A design system type style as a React Native text style. Letter spacing is in em in the
// tokens and in points in React Native.
export function textStyle(name: TypeStyleName): TextStyle {
  const style = type[name];
  return {
    ...fontStyle(style.family as FontKind, style.weight as FontWeight),
    fontSize: style.size,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing * style.size,
  };
}

function boxShadow(name: keyof typeof shadow): string {
  const s = shadow[name];
  return `${s.x}px ${s.y}px ${s.blur}px rgba(11, 22, 64, ${s.opacity})`;
}

export const shadows = {
  card: boxShadow('card'),
  sticker: boxShadow('sticker'),
};
