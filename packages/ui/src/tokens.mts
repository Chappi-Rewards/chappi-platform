import tokens from '../tokens.json' with { type: 'json' };

export type ColorName = keyof typeof tokens.color;
export type TypeStyleName = keyof typeof tokens.type;
export type Surface = 'lively' | 'calm';

export const color = tokens.color;
export const font = tokens.font;
export const type = tokens.type;
export const space = tokens.space;
export const radius = tokens.radius;
export const shadow = tokens.shadow;
export const tilt = tokens.tilt;
export const stroke = tokens.stroke;
export const touchTargetMin = tokens.touchTargetMin;
export const textContrastMin = tokens.textContrastMin;

// Money, receipts and support are calm surfaces: no stickers and no tilted pills.
export function tiltFor(
  surface: Surface,
  name: keyof typeof tokens.tilt,
): number {
  return surface === 'calm' ? 0 : tokens.tilt[name];
}

function channel(hex: string, offset: number): number {
  const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex))
    throw new RangeError(`Not a six-digit colour: ${hex}`);
  return (
    0.2126 * channel(hex, 1) +
    0.7152 * channel(hex, 3) +
    0.0722 * channel(hex, 5)
  );
}

// WCAG 2.1 contrast ratio between two colours.
export function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
}

export function meetsTextContrast(
  foreground: ColorName,
  background: ColorName,
): boolean {
  return (
    contrast(tokens.color[foreground], tokens.color[background]) >=
    tokens.textContrastMin
  );
}
