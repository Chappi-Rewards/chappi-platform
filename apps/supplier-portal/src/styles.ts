import type { CSSProperties } from 'react';
import { color, font, space, type } from '../../../packages/ui/src/index.js';

const text = (name: keyof typeof type): CSSProperties => ({
  fontFamily: type[name].family === 'display' ? font.display : font.text,
  fontSize: type[name].size,
  lineHeight: `${type[name].lineHeight}px`,
  fontWeight: type[name].weight,
});

// The portal is laid out for a phone first, as distributors use it on the road.
export const page = {
  frame: {
    maxWidth: 480,
    margin: '0 auto',
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
    background: color.white,
  } as CSSProperties,
  main: {
    flex: 1,
    padding: space[4],
    display: 'flex',
    flexDirection: 'column',
    gap: space[3],
  } as CSSProperties,
  tabs: {
    position: 'sticky',
    bottom: 0,
    display: 'flex',
    borderTop: `1px solid ${color.line}`,
    background: color.white,
  } as CSSProperties,
  tab: {
    flex: 1,
    padding: space[3],
    textAlign: 'center',
    ...text('small'),
    color: color.muted,
    textDecoration: 'none',
  } as CSSProperties,
  tabOn: { color: color['blue-deep'] } as CSSProperties,
  title: { ...text('headline'), color: color.ink, margin: 0 } as CSSProperties,
  heading: { ...text('title'), color: color.ink, margin: 0 } as CSSProperties,
  link: { display: 'block', textDecoration: 'none' } as CSSProperties,
  option: {
    ...text('body'),
    textAlign: 'left',
    padding: `${space[2]}px 0`,
    border: 0,
    borderBottom: `1px solid ${color.line}`,
    background: 'transparent',
    color: color.ink,
    cursor: 'pointer',
  } as CSSProperties,
  body: { ...text('body'), color: color.ink, margin: 0 } as CSSProperties,
  muted: { ...text('small'), color: color.muted, margin: 0 } as CSSProperties,
  row: {
    display: 'flex',
    gap: space[2],
    alignItems: 'center',
    flexWrap: 'wrap',
  } as CSSProperties,
  spread: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: space[2],
  } as CSSProperties,
  chip: {
    ...text('small'),
    padding: `${space[2]}px ${space[3]}px`,
    borderRadius: 8,
    border: 0,
    cursor: 'pointer',
    background: 'transparent',
    color: color.ink,
  } as CSSProperties,
  chipOn: {
    background: color['blue-tint'],
    color: color['blue-deep'],
  } as CSSProperties,
  item: {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    textAlign: 'left',
    background: color.white,
    cursor: 'pointer',
    padding: space[3],
    borderRadius: 12,
    border: `1px solid ${color.line}`,
    textDecoration: 'none',
  } as CSSProperties,
};
