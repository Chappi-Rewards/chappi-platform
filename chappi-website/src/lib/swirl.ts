// Swirl arms, the same geometry as the design system's Swirl component and the Lottie files.
export function swirlPaths(cx: number, cy: number, radius: number, arms = 18, twist = 1.2): string[] {
  const paths: string[] = [];
  for (let i = 0; i < arms; i += 2) {
    const a0 = (i * 2 * Math.PI) / arms;
    const a1 = ((i + 1) * 2 * Math.PI) / arms;
    const e1: string[] = [];
    const e2: string[] = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      const r = t * radius;
      const tt = twist * Math.pow(t, 0.8);
      e1.push(`${(cx + r * Math.cos(a0 + tt)).toFixed(1)} ${(cy + r * Math.sin(a0 + tt)).toFixed(1)}`);
      e2.unshift(`${(cx + r * Math.cos(a1 + tt * 1.15)).toFixed(1)} ${(cy + r * Math.sin(a1 + tt * 1.15)).toFixed(1)}`);
    }
    paths.push(`M${e1.join(' L')} L${e2.join(' L')}Z`);
  }
  return paths;
}
