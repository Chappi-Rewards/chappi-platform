import { Swirl } from './Swirl';

// The settle: the swirl turns a quarter, four pills drop in one after another and land at their tilts,
// then everything is still. Plays once on load. The app splash repeats it, so the first screen
// of the app feels like the moment the website just showed.
const PILLS = [
  { label: 'Shopping', x: 34, y: 36, tilt: -9, cls: 'bg-blue text-white ring-[5px] ring-yellow' },
  { label: 'People', x: 70, y: 44, tilt: 14, cls: 'bg-zobo text-white' },
  { label: 'Rewards', x: 36, y: 62, tilt: -4, cls: 'bg-yellow text-blue-deep' },
  { label: 'Community', x: 66, y: 70, tilt: -22, cls: 'bg-ugu text-ink' },
];

export function SettleHero() {
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-frame bg-white">
      <Swirl width={1080} height={1080} cy={0.55} arms={18} twist={1.2} animate className="absolute inset-0 h-full w-full" />
      {PILLS.map((p, i) => (
        <div
          key={p.label}
          className="settle-pill"
          style={{ left: `${p.x}%`, top: `${p.y}%`, ['--tilt' as string]: `${p.tilt}deg`, ['--delay' as string]: `${500 + i * 120}ms` }}
        >
          <span className={`pill px-[1.4em] py-[0.8em] text-[clamp(16px,3.4vw,34px)] shadow-sticker ${p.cls}`}>{p.label}</span>
        </div>
      ))}
    </div>
  );
}
