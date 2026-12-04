import { useMemo } from 'react';
import { swirlPaths } from '../lib/swirl';

type Props = {
  width: number;
  height: number;
  cx?: number;
  cy?: number;
  arms?: number;
  twist?: number;
  armClass?: string;
  animate?: boolean;
  className?: string;
};

export function Swirl({ width, height, cx = 0.5, cy = 0.55, arms = 18, twist = 1.2, armClass = 'fill-yellow', animate = false, className = '' }: Props) {
  const x = width * cx;
  const y = height * cy;
  const paths = useMemo(() => swirlPaths(x, y, Math.hypot(width, height) * 1.1, arms, twist), [x, y, width, height, arms, twist]);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <g className={animate ? 'settle-swirl' : undefined} style={{ ['--cx' as string]: `${x}px`, ['--cy' as string]: `${y}px` }}>
        {paths.map((d, i) => (
          <path key={i} d={d} className={armClass} />
        ))}
      </g>
    </svg>
  );
}
