import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { color } from '../../../packages/mobile-core/src/index.js';

// The shopper design's line icons, drawn on a 24-point grid with a 2.2 stroke.
export type IconName =
  | 'back'
  | 'check'
  | 'close'
  | 'bell'
  | 'flame'
  | 'scan'
  | 'list'
  | 'home'
  | 'pin'
  | 'tag'
  | 'user'
  | 'star'
  | 'bag'
  | 'gift'
  | 'phone'
  | 'chat'
  | 'globe'
  | 'lock'
  | 'shield'
  | 'doc'
  | 'search'
  | 'plus';

function shape(name: IconName) {
  switch (name) {
    case 'back':
      return <Path d="M15 5l-7 7 7 7" />;
    case 'check':
      return <Path d="M5 12l5 5 9-10" />;
    case 'close':
      return <Path d="M6 6l12 12M18 6L6 18" />;
    case 'bell':
      return (
        <>
          <Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" />
          <Path d="M10 20a2 2 0 0 0 4 0" />
        </>
      );
    case 'flame':
      return (
        <Path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 8 0 4 3 7 7 7z" />
      );
    case 'scan':
      return (
        <Path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" />
      );
    case 'list':
      return (
        <>
          <Path d="M9 6h11M9 12h11M9 18h11" />
          <Path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18h2" />
        </>
      );
    case 'home':
      return (
        <Path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
      );
    case 'pin':
      return (
        <>
          <Path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12z" />
          <Circle cx={12} cy={9} r={2.5} />
        </>
      );
    case 'tag':
      return (
        <>
          <Path d="M3 12V4h8l10 10-8 8z" />
          <Circle cx={8} cy={8} r={1.5} />
        </>
      );
    case 'user':
      return (
        <>
          <Circle cx={12} cy={8} r={4} />
          <Path d="M4 21a8 8 0 0 1 16 0" />
        </>
      );
    case 'star':
      return (
        <Path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z" />
      );
    case 'bag':
      return (
        <>
          <Path d="M6 7h12l-1 13H7z" />
          <Path d="M9 7a3 3 0 0 1 6 0" />
        </>
      );
    case 'gift':
      return (
        <>
          <Rect x={3} y={9} width={18} height={12} rx={1} />
          <Path d="M3 13h18M12 9v12M12 9C9 9 7 7 8 5s4 0 4 4c0-4 3-6 4-4s-1 4-4 4" />
        </>
      );
    case 'phone':
      return (
        <>
          <Rect x={7} y={2} width={10} height={20} rx={2} />
          <Path d="M11 18h2" />
        </>
      );
    case 'chat':
      return <Path d="M4 5h16v11H9l-5 4z" />;
    case 'globe':
      return (
        <>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
        </>
      );
    case 'lock':
      return (
        <>
          <Rect x={5} y={11} width={14} height={10} rx={2} />
          <Path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </>
      );
    case 'shield':
      return <Path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" />;
    case 'doc':
      return (
        <>
          <Path d="M6 3h9l4 4v14H6z" />
          <Path d="M9 12h7M9 16h7" />
        </>
      );
    case 'search':
      return (
        <>
          <Circle cx={11} cy={11} r={7} />
          <Path d="M20 20l-4-4" />
        </>
      );
    case 'plus':
      return <Path d="M12 5v14M5 12h14" />;
  }
}

export function Icon({
  name,
  size = 22,
  tint = color.ink,
}: {
  name: IconName;
  size?: number;
  tint?: string;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={tint}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {shape(name)}
    </Svg>
  );
}
