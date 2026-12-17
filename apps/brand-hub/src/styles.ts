import type { CSSProperties } from 'react';
import { color } from '../../../packages/ui/src/index.js';

// The Brand Hub design (pilot interfaces): a desktop console with a side menu.
const ink = color.ink;
const muted = '#4F5B7D';
const line = '#DCE3F5';
const tint = '#EAF0FF';
const blue = '#205FF8';
const deep = '#0F2E9E';
const display = "Poppins, 'Arial Black', sans-serif";
const text = 'Lato, Arial, sans-serif';

export const hub = {
  frame: { display: 'flex', minHeight: '100vh', fontFamily: text, color: ink, background: '#F6F8FF' } as CSSProperties,
  aside: {
    width: 232,
    flexShrink: 0,
    background: '#FFFFFF',
    borderRight: `1px solid ${line}`,
    padding: '20px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  } as CSSProperties,
  logo: { width: 100, height: 26, objectFit: 'contain', objectPosition: 'left', margin: '0 0 6px 8px' } as CSSProperties,
  brandName: { fontSize: 12, fontWeight: 900, color: muted, margin: '0 0 12px 8px' } as CSSProperties,
  nav: (on: boolean): CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '10px 12px',
    borderRadius: 10,
    fontSize: 14,
    fontWeight: on ? 900 : 700,
    color: on ? deep : muted,
    background: on ? tint : 'transparent',
    textDecoration: 'none',
  }),
  me: { padding: '10px 12px', borderRadius: 10, background: '#F6F8FF' } as CSSProperties,
  main: { flex: 1, minWidth: 0, padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: 18 } as CSSProperties,
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } as CSSProperties,
  wrap: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' } as CSSProperties,
  h1: { fontFamily: display, fontWeight: 800, letterSpacing: '-0.02em', fontSize: 26, margin: 0 } as CSSProperties,
  h2: { fontFamily: display, fontWeight: 700, fontSize: 18, margin: 0 } as CSSProperties,
  stats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 } as CSSProperties,
  card: { background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 } as CSSProperties,
  label: { fontSize: 13, fontWeight: 700, color: muted, margin: 0 } as CSSProperties,
  big: { fontFamily: display, fontWeight: 800, fontSize: 28, margin: 0 } as CSSProperties,
  muted: { fontSize: 13, color: muted, margin: 0 } as CSSProperties,
  body: { fontSize: 15, margin: 0 } as CSSProperties,
  table: { borderCollapse: 'collapse', width: '100%' } as CSSProperties,
  th: { fontWeight: 900, fontSize: 12, textAlign: 'left', padding: '10px 12px', color: muted, borderBottom: `1px solid ${line}`, letterSpacing: '0.04em' } as CSSProperties,
  td: { fontSize: 14, padding: '11px 12px', borderBottom: `1px solid ${tint}` } as CSSProperties,
  right: { textAlign: 'right' } as CSSProperties,
  link: { color: blue, fontWeight: 900, textDecoration: 'none', cursor: 'pointer', background: 'none', border: 0, padding: 0, fontSize: 14 } as CSSProperties,
  pill: (tone: 'live' | 'calm' | 'warn' | 'done'): CSSProperties => ({
    display: 'inline-block',
    padding: '6px 12px',
    borderRadius: 999,
    fontWeight: 900,
    fontSize: 12,
    lineHeight: 1,
    background: { live: '#DDF7E8', calm: tint, warn: '#FFF1D6', done: '#EEF0F5' }[tone],
    color: { live: '#0D6B3A', calm: deep, warn: '#8A5A00', done: muted }[tone],
  }),
  steps: { display: 'flex', gap: 8, flexWrap: 'wrap' } as CSSProperties,
  step: (on: boolean, done: boolean): CSSProperties => ({
    padding: '8px 14px',
    borderRadius: 999,
    fontSize: 13,
    fontWeight: 900,
    background: on ? blue : done ? tint : '#FFFFFF',
    color: on ? '#FFFFFF' : done ? deep : muted,
    border: `1px solid ${on ? blue : line}`,
  }),
  choice: (on: boolean): CSSProperties => ({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 12,
    border: `2px solid ${on ? blue : line}`,
    background: on ? tint : '#FFFFFF',
    cursor: 'pointer',
    textAlign: 'left',
    width: '100%',
    fontFamily: text,
    color: ink,
  }),
  bar: (share: number): CSSProperties => ({ height: 10, borderRadius: 5, background: blue, width: `${Math.max(2, Math.min(100, share))}%` }),
  track: { height: 10, borderRadius: 5, background: tint, flex: 1 } as CSSProperties,
  input: { fontFamily: text, fontSize: 15, padding: '10px 12px', borderRadius: 10, border: `1px solid ${line}`, color: ink } as CSSProperties,
  error: { color: '#C0262D', fontSize: 14, fontWeight: 700, margin: 0 } as CSSProperties,
  code: { fontFamily: display, fontWeight: 800, fontSize: 22, letterSpacing: '0.06em', margin: 0 } as CSSProperties,
};
