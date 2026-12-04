// Die-cut stickers: one shape, one fill, a 6px white edge and a lift.
type Kind = 'points' | 'heart' | 'smile' | 'route' | 'new' | 'pin' | 'deals' | 'fresh';

const STAR = Array.from({ length: 24 }, (_, i) => {
  const r = i % 2 === 0 ? 46 : 36;
  const a = (Math.PI * 2 * i) / 24 - Math.PI / 2;
  return `${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`;
}).join(' ');

const cut = { stroke: '#fff', strokeWidth: 12, strokeLinejoin: 'round' as const, paintOrder: 'stroke fill' };
const line = { stroke: '#0B1640', fill: 'none', strokeWidth: 5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export function Sticker({ kind, size = 96, tilt = 0, className = '', label }: { kind: Kind; size?: number; tilt?: number; className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`overflow-visible drop-shadow-[0_8px_18px_rgba(11,22,64,0.22)] ${className}`}
      style={{ transform: `rotate(${tilt}deg)` }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {kind === 'points' && (
        <>
          <circle cx="50" cy="50" r="42" fill="#FFC702" {...cut} />
          <circle cx="50" cy="50" r="33" fill="none" stroke="#0F2E9E" strokeWidth="3" />
          <text x="50" y="54" textAnchor="middle" fontSize="24" fill="#0F2E9E" fontFamily="Poppins" fontWeight="800">+50</text>
          <text x="50" y="70" textAnchor="middle" fontSize="10" fill="#0F2E9E" fontFamily="Lato" fontWeight="900" letterSpacing="1.5">PTS</text>
        </>
      )}
      {kind === 'heart' && <path d="M50 84 C20 64 10 48 14 34 C18 20 38 16 50 32 C62 16 82 20 86 34 C90 48 80 64 50 84Z" fill="#E8337A" {...cut} />}
      {kind === 'smile' && (
        <>
          <circle cx="50" cy="50" r="42" fill="#FFC702" {...cut} />
          <ellipse cx="37" cy="42" rx="5" ry="7" fill="#0B1640" />
          <ellipse cx="63" cy="42" rx="5" ry="7" fill="#0B1640" />
          <path d="M32 60 Q50 76 68 60" {...line} />
        </>
      )}
      {kind === 'route' && (
        <>
          <circle cx="50" cy="50" r="42" fill="#38B6FF" {...cut} />
          <path d="M30 50 H70 M56 36 L70 50 L56 64" {...line} />
        </>
      )}
      {kind === 'new' && (
        <>
          <polygon points={STAR} fill="#FF7A1A" {...cut} />
          <text x="50" y="57" textAnchor="middle" fontSize="19" fill="#0B1640" fontFamily="Poppins" fontWeight="800">NEW</text>
        </>
      )}
      {kind === 'fresh' && (
        <>
          <circle cx="50" cy="50" r="42" fill="#1FA855" {...cut} />
          <path d="M28 44 H72 L66 70 H34 Z M38 44 L46 28 M62 44 L54 28 M44 54 V62 M56 54 V62" {...line} />
        </>
      )}
      {kind === 'pin' && (
        <>
          <path d="M50 92 C38 76 22 60 22 40 C22 24 35 12 50 12 C65 12 78 24 78 40 C78 60 62 76 50 92Z" fill="#205FF8" {...cut} />
          <circle cx="50" cy="40" r="16" fill="#fff" />
          <circle cx="50" cy="40" r="6" fill="#FFC702" />
        </>
      )}
      {kind === 'deals' && (
        <>
          <path d="M14 34 L36 14 H84 Q88 14 88 18 V82 Q88 86 84 86 H36 L14 66 Q10 50 14 34Z" fill="#205FF8" {...cut} />
          <circle cx="30" cy="50" r="6" fill="#FFC702" />
          <text x="62" y="60" textAnchor="middle" fontSize="30" fill="#fff" fontFamily="Poppins" fontWeight="800">₦</text>
        </>
      )}
    </svg>
  );
}
