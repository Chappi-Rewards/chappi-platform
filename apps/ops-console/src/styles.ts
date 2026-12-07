import type { CSSProperties } from 'react';
import { color, font, space, type } from '../../../packages/ui/src/index.js';

const text = (name: keyof typeof type): CSSProperties => ({
  fontFamily: type[name].family === 'display' ? font.display : font.text,
  fontSize: type[name].size,
  lineHeight: `${type[name].lineHeight}px`,
  fontWeight: type[name].weight,
});

// Layout of the console pages; components come from packages/ui.
export const page = {
  signIn: {
    maxWidth: 420,
    margin: '10vh auto',
    padding: space[4],
  } as CSSProperties,
  frame: {
    display: 'flex',
    minHeight: '100vh',
    background: color.white,
  } as CSSProperties,
  nav: {
    width: 220,
    borderRight: `1px solid ${color.line}`,
    padding: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[2],
  } as CSSProperties,
  navLink: {
    ...text('body'),
    color: color.ink,
    textDecoration: 'none',
    padding: `${space[2]}px ${space[3]}px`,
    borderRadius: 8,
  } as CSSProperties,
  navOn: {
    background: color['blue-tint'],
    color: color['blue-deep'],
  } as CSSProperties,
  who: {
    marginTop: 'auto',
    ...text('small'),
    color: color.muted,
  } as CSSProperties,
  main: {
    flex: 1,
    padding: space[6],
    display: 'flex',
    flexDirection: 'column',
    gap: space[4],
  } as CSSProperties,
  title: { ...text('headline'), color: color.ink, margin: 0 } as CSSProperties,
  body: { ...text('body'), color: color.ink, margin: 0 } as CSSProperties,
  muted: { ...text('small'), color: color.muted, margin: 0 } as CSSProperties,
  columns: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
    gap: space[4],
    alignItems: 'start',
  } as CSSProperties,
  message: {
    padding: space[3],
    borderRadius: 12,
    border: `1px solid ${color.line}`,
  } as CSSProperties,
  fromSupport: { background: color['blue-tint'] } as CSSProperties,
  row: {
    display: 'flex',
    gap: space[2],
    alignItems: 'center',
  } as CSSProperties,
};
