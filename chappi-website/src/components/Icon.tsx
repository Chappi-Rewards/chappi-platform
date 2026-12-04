// The Chappi starter icon set: 32px grid, 2.5px round-capped line, one colour.
const PATHS: Record<string, string[]> = {
  bag: ['M8 11H24L23 27H9Z', 'M12 11V9a4 4 0 0 1 8 0v2'],
  basket: ['M5 13H27L24 26H8Z', 'M11 13L15 6M21 13L17 6M12 18v4M16 18v4M20 18v4'],
  points: ['M16 5a11 11 0 1 0 0 22a11 11 0 1 0 0-22Z', 'M16 10.5l1.7 3.6 3.9.5-2.9 2.7.8 3.9-3.5-1.9-3.5 1.9.8-3.9-2.9-2.7 3.9-.5z'],
  gift: ['M6 13H26V18H6Z', 'M8 18V27H24V18M16 13V27', 'M16 13c-3 0-6-2-5-5 1-2 4 0 5 5 1-5 4-7 5-5 1 3-2 5-5 5'],
  store: ['M5 13L7 6H25L27 13', 'M5 13a3.6 3.6 0 0 0 7.3 0 3.6 3.6 0 0 0 7.4 0 3.6 3.6 0 0 0 7.3 0', 'M7 16V27H25V16M13 27V20H19V27'],
  pin: ['M16 28C11 22 7 18 7 13a9 9 0 0 1 18 0c0 5-4 9-9 15Z', 'M16 9.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7Z'],
  heart: ['M16 26C8 20 5 16 6 11c1-4 7-5 10 0 3-5 9-4 10 0 1 5-2 9-10 15Z'],
  deals: ['M5 16V6H15L27 18 18 27Z', 'M10 9.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6Z'],
  delivery: ['M3 9H19V22H3Z', 'M19 13H24L28 17V22H19', 'M8 20.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z', 'M23 20.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z'],
  community: ['M12 7a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z', 'M4 26c0-6 4-8 8-8s8 2 8 8', 'M22 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z', 'M22 18c4 0 6 2 6 7'],
  chart: ['M6 26V6M6 26H27', 'M11 21l5-6 4 3 6-8'],
  support: ['M5 8H27V22H14L8 27V22H5Z', 'M11 15h.01M16 15h.01M21 15h.01'],
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'stroke-blue', size = 32 }: { name: IconName; className?: string; size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {PATHS[name].map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
