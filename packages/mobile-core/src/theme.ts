import type { TextStyle } from 'react-native';
import {
  color,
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

function family(name: TypeStyleName): string {
  const style = type[name];
  if (style.family === 'display')
    return style.weight >= 800
      ? fontFamily.display[800]
      : fontFamily.display[700];
  if (style.weight >= 900) return fontFamily.text[900];
  return style.weight >= 700 ? fontFamily.text[700] : fontFamily.text[400];
}

// A design system type style as a React Native text style. Letter spacing is in em in the
// tokens and in points in React Native.
export function textStyle(name: TypeStyleName): TextStyle {
  const style = type[name];
  return {
    fontFamily: family(name),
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
